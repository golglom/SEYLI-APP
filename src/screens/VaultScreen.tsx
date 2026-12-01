import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, AppState, Image, View } from 'react-native';
import { shareText } from '../lib/emergency';
import { copyToClipboard, haptic } from '../lib/native';
import { clearPlainCaptures, materializeCapture } from '../lib/captures';
import { dossierFilename, shareTextFile } from '../lib/export';
import { openSecuritySettings, permissionStatus } from '../lib/permissions';
import { useApp } from '../store';
import { radius } from '../theme';
import {
  AppText,
  Badge,
  Btn,
  Card,
  Chip,
  Divider,
  EmptyState,
  Field,
  IconButton,
  IconTile,
  Note,
  SectionTitle,
  Sheet,
} from '../ui/kit';
import { BentoPanel, BentoScreen } from '../ui/bento';
import { FadeIn, PulseRing, Shimmer } from '../ui/motion';
import {
  Evidence,
  EvidenceStatus,
  PLATFORMS,
  SEVERITIES,
  STATUSES,
  SeverityLevel,
  SocialPlatform,
} from '../types';

const platformLabel = (key: SocialPlatform) =>
  PLATFORMS.find((p) => p.key === key)?.label ?? key;

const severityLabel = (key: SeverityLevel) =>
  SEVERITIES.find((s) => s.key === key)?.label ?? key;

const statusLabel = (key: EvidenceStatus) =>
  STATUSES.find((s) => s.key === key)?.label ?? key;

export default function VaultScreen() {
  const { palette, state, addEvidence, updateEvidence, deleteEvidence, verifyPin, savePin } = useApp();
  const [unlocked, setUnlocked] = useState(!state.biometricLock);
  const [pin, setPin] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [cooldown, setCooldown] = useState(0);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSetupOpen, setPinSetupOpen] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [biometricsReady, setBiometricsReady] = useState<boolean | null>(null);
  const shake = useRef(new Animated.Value(0)).current;
  const [filter, setFilter] = useState<'ALL' | SeverityLevel>('ALL');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Evidence | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [previewUri, setPreviewUri] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [platform, setPlatform] = useState<SocialPlatform>('WHATSAPP');
  const [handle, setHandle] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [severity, setSeverity] = useState<SeverityLevel>('MODERATE');

  // La disponibilité de la biométrie décide du message affiché : sans capteur
  // ni empreinte enrôlée, proposer « Déverrouiller » seul enfermait l'utilisateur.
  useEffect(() => {
    permissionStatus('biometrics')
      .then((status) => setBiometricsReady(status === 'granted'))
      .catch(() => setBiometricsReady(false));
  }, []);

  // Un coffre se referme quand l'application passe en arrière-plan : sinon les
  // preuves restent lisibles par quiconque reprend le téléphone.
  useEffect(() => {
    if (!state.biometricLock) return;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') return;
      setUnlocked(false);
      setSelected(null);
      setPin('');
      setPreviewUri(null);
      // Les captures sont chiffrées au repos : la copie lisible du cache ne
      // doit pas survivre au verrouillage.
      void clearPlainCaptures();
    });
    return () => subscription.remove();
  }, [state.biometricLock]);

  // Le verrou peut être activé depuis Confidentialité alors que l'écran est
  // monté : il doit se refermer, pas rester ouvert avec l'ancien état.
  useEffect(() => {
    if (state.biometricLock) setUnlocked(false);
  }, [state.biometricLock]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    let alive = true;
    setPreviewUri(null);
    const uri = selected?.screenshotUri;
    if (!uri || state.hidePreviews) return () => { alive = false; };
    materializeCapture(uri).then((plain) => {
      if (alive) setPreviewUri(plain);
    });
    return () => {
      alive = false;
    };
  }, [selected, state.hidePreviews]);

  const unreadableCount = useMemo(
    () => state.evidences.filter((ev) => ev.unreadable).length,
    [state.evidences]
  );

  const evidences = useMemo(() => {
    return state.evidences.filter((ev) => {
      const matchesSeverity = filter === 'ALL' || ev.severity === filter;
      const search = query.trim().toLowerCase();
      const matchesQuery =
        !search ||
        ev.title.toLowerCase().includes(search) ||
        ev.contentExcerpt.toLowerCase().includes(search) ||
        ev.perpetratorHandle.toLowerCase().includes(search);
      return matchesSeverity && matchesQuery;
    });
  }, [state.evidences, filter, query]);

  const shakeOnce = () => {
    shake.setValue(0);
    Animated.sequence(
      [1, -1, 0.6, 0].map((toValue) =>
        Animated.timing(shake, { toValue, duration: 70, useNativeDriver: true })
      )
    ).start();
  };

  const openVault = () => {
    setUnlocked(true);
    setAttempts(0);
    setCooldown(0);
    setPinError(null);
    void haptic('success');
  };

  /**
   * Biométrie d'abord. Le code du téléphone (schéma, NIP) n'est pas accepté
   * comme raccourci : sinon le coffre ne serait protégé que par le déverrouillage
   * de l'appareil, que le harceleur peut connaître.
   */
  const unlockWithBiometrics = async (): Promise<'opened' | 'cancelled' | 'unavailable'> => {
    try {
      const LocalAuthentication = await import('expo-local-authentication');
      const [hasHardware, enrolled] = await Promise.all([
        LocalAuthentication.hasHardwareAsync(),
        LocalAuthentication.isEnrolledAsync(),
      ]);
      if (!hasHardware || !enrolled) {
        setBiometricsReady(false);
        return 'unavailable';
      }
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Déverrouiller le coffre SEYLI',
        cancelLabel: 'Utiliser mon code',
        fallbackLabel: 'Utiliser mon code',
        disableDeviceFallback: true,
      });
      if (!result.success) return 'cancelled';
      openVault();
      return 'opened';
    } catch {
      return 'unavailable';
    }
  };

  const unlock = async () => {
    if (unlocking || cooldown > 0) return;
    setUnlocking(true);
    setPinError(null);
    try {
      if (state.biometricLock) {
        const biometrics = await unlockWithBiometrics();
        if (biometrics === 'opened') return;
      }

      if (state.pinHash) {
        if (!pin.trim()) {
          setPinError('Saisis ton code à 4 à 8 chiffres.');
          return;
        }
        let ok = false;
        try {
          ok = await verifyPin(pin);
        } catch {
          Alert.alert(
            'Vérification impossible',
            "Le chiffrement de l'appareil n'a pas répondu. Relance l'application puis réessaie."
          );
          return;
        }
        if (ok) {
          setPin('');
          openVault();
          return;
        }
        const next = attempts + 1;
        setAttempts(next);
        setPin('');
        shakeOnce();
        if (next >= 5) {
          setCooldown(30);
          setPinError('Trop d’essais : coffre bloqué 30 secondes.');
        } else {
          setPinError(`Code incorrect. Encore ${5 - next} essai(s) avant blocage.`);
        }
        return;
      }

      // Ni biométrie validée ni code : le coffre s'ouvrait en silence, donc sans
      // protection. On propose désormais d'en créer un, avec une sortie explicite.
      setPinSetupOpen(true);
    } finally {
      setUnlocking(false);
    }
  };

  const createPin = async () => {
    const code = newPin.trim();
    if (!/^\d{4,8}$/.test(code)) {
      Alert.alert('Code invalide', 'Choisis un code de 4 à 8 chiffres.');
      return;
    }
    if (code !== confirmPin.trim()) {
      Alert.alert('Les codes diffèrent', 'Saisis deux fois le même code.');
      return;
    }
    try {
      const saved = await savePin(code);
      if (!saved) {
        Alert.alert('Code non enregistré', 'Le chiffrement de l’appareil n’a pas répondu. Réessaie.');
        return;
      }
    } catch {
      Alert.alert('Code non enregistré', 'Réessaie dans un instant.');
      return;
    }
    setNewPin('');
    setConfirmPin('');
    setPinSetupOpen(false);
    openVault();
  };

  const buildDossier = (items: Evidence[]) =>
    [
      'SEYLI — DOSSIER DE PREUVES',
      `Généré le ${new Date().toLocaleString('fr-FR')}`,
      `Nombre de preuves : ${items.length}`,
      '',
      ...items.flatMap((ev, index) => [
        `${index + 1}. ${ev.title}`,
        `Plateforme : ${platformLabel(ev.platform)} • Gravité : ${severityLabel(ev.severity)} • Statut : ${statusLabel(ev.status)}`,
        ev.perpetratorHandle ? `Auteur : ${ev.perpetratorHandle}` : '',
        `Date : ${new Date(ev.createdAt).toLocaleString('fr-FR')}`,
        `Contenu : ${ev.contentExcerpt}`,
        ev.aiSummary ? `Analyse : ${ev.aiSummary}` : '',
        '',
      ]),
      'Assistance Togo : Allô 1011 (24h/24) • ANCy : +228 97 52 58 58',
    ]
      .filter(Boolean)
      .join('\n');

  const saveNew = () => {
    if (!title.trim() || !excerpt.trim()) {
      Alert.alert('Champs requis', 'Renseigne un titre et une description.');
      return;
    }
    addEvidence({
      title: title.trim().slice(0, 120),
      platform,
      perpetratorHandle: handle.trim().slice(0, 80),
      contentExcerpt: excerpt.trim().slice(0, 2000),
      severity,
      categories: [],
      status: 'ARCHIVED',
    });
    setTitle('');
    setHandle('');
    setExcerpt('');
    setSeverity('MODERATE');
    setAddOpen(false);
    void haptic('success');
  };

  if (state.biometricLock && !unlocked) {
    return (
      <BentoScreen>
        <BentoPanel contentStyle={{ alignItems: 'center', gap: 14, paddingVertical: 34 }}>
          <View style={{ width: 170, height: 170, alignItems: 'center', justifyContent: 'center' }}>
            <PulseRing color={palette.primary + '66'} size={166} />
            <Animated.View
              style={{
                transform: [
                  { translateX: shake.interpolate({ inputRange: [-1, 1], outputRange: [-9, 9] }) },
                ],
              }}
            >
              <IconTile name={cooldown > 0 ? 'alert-circle' : 'lock-closed'} size={84} />
            </Animated.View>
          </View>
          <AppText variant="h3">
            {cooldown > 0 ? 'Coffre bloqué quelques instants' : 'Coffre verrouillé'}
          </AppText>
          <AppText variant="bodySm" color={palette.muted} style={{ textAlign: 'center', maxWidth: 290 }}>
            {cooldown > 0
              ? `Trop de codes incorrects. Nouvel essai dans ${cooldown} s.`
              : 'Tes preuves sont protégées. Déverrouille avec ta biométrie ou ton code SEYLI.'}
          </AppText>

          <View style={{ width: '100%', borderRadius: radius.pill, overflow: 'hidden' }}>
            <Btn
              label={unlocking ? 'Vérification…' : 'Déverrouiller'}
              icon="finger-print"
              loading={unlocking}
              disabled={cooldown > 0}
              onPress={unlock}
            />
            {cooldown === 0 && !unlocking ? <Shimmer color="#FFFFFF44" /> : null}
          </View>

          {state.pinHash ? (
            <Field
              label="CODE DE SECOURS"
              value={pin}
              onChangeText={(value) => {
                setPin(value.replace(/\D/g, ''));
                setPinError(null);
              }}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={8}
              editable={cooldown === 0}
              placeholder="••••"
              style={{ width: '100%' }}
            />
          ) : null}

          {pinError ? (
            <Note tone="error" icon="alert-circle-outline">
              {pinError}
            </Note>
          ) : null}

          {!state.pinHash && cooldown === 0 ? (
            <Btn
              label="Créer un code SEYLI"
              icon="key-outline"
              variant="secondary"
              onPress={() => setPinSetupOpen(true)}
              style={{ width: '100%' }}
            />
          ) : null}

          {biometricsReady === false ? (
            <>
              <Note>
                Aucune empreinte ni visage enregistré sur ce téléphone : la biométrie ne peut pas
                s’ouvrir. Tu peux l’activer dans les réglages Android, ou protéger le coffre avec un
                code SEYLI.
              </Note>
              <Btn
                label="Activer la biométrie"
                icon="finger-print-outline"
                variant="ghost"
                onPress={openSecuritySettings}
              />
            </>
          ) : null}

          {state.pinHash ? (
            <AppText variant="caption" color={palette.muted} style={{ textAlign: 'center' }}>
              Code oublié ? Déverrouille par biométrie, puis change ton code dans Confidentialité.
            </AppText>
          ) : null}
        </BentoPanel>

        <Sheet
          visible={pinSetupOpen}
          onClose={() => setPinSetupOpen(false)}
          title="Protéger le coffre"
        >
          <AppText variant="bodySm" color={palette.muted}>
            Un code de 4 à 8 chiffres sert de secours quand la biométrie n’est pas disponible ou
            quand elle échoue. Il reste sur ce téléphone.
          </AppText>
          <Field
            label="NOUVEAU CODE"
            value={newPin}
            onChangeText={(value) => setNewPin(value.replace(/\D/g, ''))}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={8}
            placeholder="••••"
          />
          <Field
            label="CONFIRME LE CODE"
            value={confirmPin}
            onChangeText={(value) => setConfirmPin(value.replace(/\D/g, ''))}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={8}
            placeholder="••••"
          />
          <Btn label="Créer mon code" icon="checkmark-circle-outline" onPress={createPin} />
          <Btn
            label="Ouvrir sans code cette fois"
            variant="ghost"
            onPress={() => {
              setPinSetupOpen(false);
              openVault();
            }}
          />
          <AppText variant="caption" color={palette.muted}>
            Sans code, le coffre reste ouvert tant que la biométrie n’a pas été validée : un code est
            conseillé si tu prêtes ton téléphone.
          </AppText>
        </Sheet>
      </BentoScreen>
    );
  }

  return (
    <>
      <BentoScreen>
        <BentoPanel contentStyle={{ gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <IconTile name="shield-checkmark" size={44} />
            <View style={{ flex: 1 }}>
              <AppText variant="title">Coffre de preuves</AppText>
              <AppText variant="caption" color={palette.muted}>
                {state.evidences.length} preuve(s) • stockage local
              </AppText>
            </View>
            <Btn label="Ajouter" icon="add" compact onPress={() => setAddOpen(true)} />
            {state.biometricLock ? (
              <IconButton
                name="lock-closed-outline"
                size={18}
                accessibilityLabel="Verrouiller le coffre"
                onPress={() => {
                  setSelected(null);
                  setPin('');
                  setUnlocked(false);
                  setPreviewUri(null);
                  void clearPlainCaptures();
                }}
              />
            ) : null}
          </View>
          <Field placeholder="Rechercher une preuve, un compte…" value={query} onChangeText={setQuery} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip label="Toutes" active={filter === 'ALL'} onPress={() => setFilter('ALL')} />
            {SEVERITIES.map((s) => (
              <Chip key={s.key} label={s.label} active={filter === s.key} onPress={() => setFilter(s.key)} />
            ))}
          </View>
          <Note icon="key-outline">
            Tes preuves sont chiffrées sur ce téléphone. Si Android perd sa clé de chiffrement
            (désinstallation, changement de verrouillage, restauration), elles deviennent
            illisibles et aucun code SEYLI ne peut les rouvrir.
          </Note>
          {unreadableCount ? (
            <Note tone="error" icon="alert-circle-outline">
              {unreadableCount} preuve(s) ne peuvent plus être déchiffrées sur cet appareil.
            </Note>
          ) : null}
        </BentoPanel>

        {evidences.length === 0 ? (
          <BentoPanel style={{ alignItems: 'center' }}>
            <EmptyState
              icon="lock-open-outline"
              title="Ton coffre est vide"
              body="Analyse un message ou ajoute une preuve manuellement. Elle restera sur ton téléphone."
              action={<Btn label="Ajouter une preuve" icon="add" onPress={() => setAddOpen(true)} />}
            />
          </BentoPanel>
        ) : (
          evidences.map((ev, index) => (
            <FadeIn key={ev.id} delay={Math.min(index, 8) * 45}>
            <BentoPanel
              onPress={() => {
                setSelected(ev);
                setNotes(ev.notes ?? '');
              }}
              accessibilityLabel={`Ouvrir la preuve ${ev.title}`}
              contentStyle={{ gap: 10 }}
            >
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Badge
                    label={SEVERITIES.find((s) => s.key === ev.severity)?.label ?? ev.severity}
                    color={palette.severity[ev.severity]}
                  />
                  <Badge
                    label={STATUSES.find((s) => s.key === ev.status)?.label ?? ev.status}
                    color={ev.status === 'ARCHIVED' ? palette.muted : palette.primary}
                  />
                  <View style={{ flex: 1 }} />
                  <AppText variant="micro" color={palette.muted}>
                    {platformLabel(ev.platform)}
                  </AppText>
                </View>
                <AppText variant="subtitle" numberOfLines={2}>
                  {ev.title}
                </AppText>
                {!state.hidePreviews ? (
                  <AppText variant="bodySm" color={palette.muted} numberOfLines={2}>
                    {ev.contentExcerpt}
                  </AppText>
                ) : (
                  <AppText variant="caption" color={palette.muted}>
                    Aperçu masqué (confidentialité)
                  </AppText>
                )}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <AppText variant="micro" color={palette.muted}>
                    {new Date(ev.createdAt).toLocaleDateString('fr-FR')} · {new Date(ev.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                  </AppText>
                  {ev.urgencyScore != null ? (
                    <AppText variant="micro" color={palette.severity[ev.severity]}>
                      URGENCE {ev.urgencyScore}/100
                    </AppText>
                  ) : null}
                </View>
            </BentoPanel>
            </FadeIn>
          ))
        )}

        {state.evidences.length ? (
          <Btn
            label="Exporter le dossier complet"
            icon="share-outline"
            variant="secondary"
            onPress={async () => {
              const body = buildDossier(state.evidences);
              // Fichier .txt réel (mail, Drive, plainte…), avec repli sur le
              // partage de texte si l'appelant ne gère pas les fichiers.
              const shared = await shareTextFile({
                filename: dossierFilename(),
                body,
                dialogTitle: 'Dossier SEYLI',
              });
              if (!shared) shareText('Dossier SEYLI', body);
            }}
          />
        ) : null}
      </BentoScreen>

      <Sheet visible={addOpen} onClose={() => setAddOpen(false)} title="Nouvelle preuve">
        <Field label="TITRE" value={title} onChangeText={setTitle} maxLength={120} placeholder="Ex. Insultes répétées sur TikTok" />
        <AppText variant="micro" color={palette.muted}>
          PLATEFORME
        </AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {PLATFORMS.map((p) => (
            <Chip key={p.key} label={p.label} active={platform === p.key} onPress={() => setPlatform(p.key)} />
          ))}
        </View>
        <Field
          label="COMPTE / NUMÉRO DE L’AUTEUR"
          value={handle}
          onChangeText={setHandle}
          maxLength={80}
          placeholder="@compte ou +228…"
        />
        <Field
          label="MESSAGE OU DESCRIPTION"
          value={excerpt}
          onChangeText={setExcerpt}
          multiline
          maxLength={2000}
          placeholder="Copie le message reçu ou décris les faits…"
        />
        <AppText variant="micro" color={palette.muted}>
          GRAVITÉ
        </AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {SEVERITIES.map((s) => (
            <Chip key={s.key} label={s.label} active={severity === s.key} onPress={() => setSeverity(s.key)} />
          ))}
        </View>
        <Btn label="Enregistrer" icon="save-outline" onPress={saveNew} />
      </Sheet>

      <Sheet
        visible={!!selected}
        onClose={() => {
          setSelected(null);
          void clearPlainCaptures();
        }}
        title="Détail de la preuve"
      >
        {selected ? (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Badge
                label={SEVERITIES.find((s) => s.key === selected.severity)?.label ?? selected.severity}
                color={palette.severity[selected.severity]}
              />
              <Badge label={platformLabel(selected.platform)} color={palette.secondary} />
              {selected.urgencyScore != null ? (
                <Badge label={`Urgence ${selected.urgencyScore}/100`} color={palette.error} />
              ) : null}
            </View>
            <AppText variant="h3">{selected.title}</AppText>
            <AppText variant="caption" color={palette.muted}>
              {new Date(selected.createdAt).toLocaleString('fr-FR')}
              {selected.perpetratorHandle ? ` • ${selected.perpetratorHandle}` : ''}
            </AppText>
            {previewUri ? (
              <Image
                source={{ uri: previewUri }}
                style={{ width: '100%', height: 180, borderRadius: radius.md }}
                resizeMode="cover"
              />
            ) : null}
            <AppText variant="bodySm">{selected.contentExcerpt}</AppText>
            {selected.aiSummary ? (
              <Card tone="alt" style={{ gap: 6 }}>
                <AppText variant="micro" color={palette.tertiary}>
                  ANALYSE SEYLI
                </AppText>
                <AppText variant="caption">{selected.aiSummary}</AppText>
              </Card>
            ) : null}
            {selected.detectedKeywords?.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {selected.detectedKeywords.map((keyword) => (
                  <Badge key={keyword} label={keyword} color={palette.muted} />
                ))}
              </View>
            ) : null}
            <Divider />
            <AppText variant="micro" color={palette.muted}>
              STATUT
            </AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {STATUSES.map((s) => (
                <Chip
                  key={s.key}
                  label={s.label}
                  active={selected.status === s.key}
                  onPress={() => {
                    updateEvidence(selected.id, { status: s.key });
                    setSelected({ ...selected, status: s.key });
                  }}
                />
              ))}
            </View>
            <Field label="NOTES" value={notes} onChangeText={setNotes} multiline maxLength={1000} />
            <Btn
              label="Enregistrer les notes"
              icon="save-outline"
              variant="secondary"
              onPress={() => {
                updateEvidence(selected.id, { notes: notes.trim() || undefined });
                setSelected(null);
              }}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn
                label="Partager"
                icon="share-outline"
                variant="ghost"
                compact
                onPress={async () => {
                  const body = buildDossier([selected]);
                  const shared = await shareTextFile({
                    filename: dossierFilename('seyli-preuve'),
                    body,
                    dialogTitle: selected.title,
                  });
                  if (!shared) shareText(selected.title, body);
                }}
                style={{ flex: 1 }}
              />
              <Btn
                label="Copier"
                icon="copy-outline"
                variant="ghost"
                compact
                onPress={async () => {
                  const copied = await copyToClipboard(buildDossier([selected]));
                  Alert.alert(
                    copied ? 'Copié' : 'Copie impossible',
                    copied
                      ? 'Le dossier est dans le presse-papiers.'
                      : 'Le presse-papiers est indisponible sur cet appareil.'
                  );
                }}
                style={{ flex: 1 }}
              />
            </View>
            <Btn
              label="Supprimer cette preuve"
              icon="trash-outline"
              variant="danger"
              onPress={() =>
                Alert.alert('Supprimer la preuve ?', 'Cette action est définitive.', [
                  { text: 'Annuler', style: 'cancel' },
                  {
                    text: 'Supprimer',
                    style: 'destructive',
                    onPress: () => {
                      deleteEvidence(selected.id);
                      setSelected(null);
                    },
                  },
                ])
              }
            />
          </>
        ) : null}
      </Sheet>
    </>
  );
}
