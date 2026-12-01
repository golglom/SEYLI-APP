import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { EMERGENCY_NUMBERS, GUIDE_STEPS } from '../data/static';
import { dial } from '../lib/emergency';
import {
  explainDenied,
  type PermissionKey,
  type PermissionState,
  type PermissionStatus,
  readAllPermissions,
  requestPermission,
} from '../lib/permissions';
import { notifyNow } from '../lib/notifications';
import { useNav } from '../navigation';
import { useApp } from '../store';
import { radius, type ThemeMode } from '../theme';
import { AppText, Badge, Btn, Chip, Divider, IconTile, SectionTitle } from '../ui/kit';
import { BentoPanel, BentoScreen } from '../ui/bento';
import { Skeleton } from '../ui/motion';

function Row({
  icon,
  title,
  subtitle,
  onPress,
  danger,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle?: string;
  onPress: () => void;
  danger?: boolean;
}) {
  const { palette } = useApp();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 11,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <IconTile name={icon} size={38} tone={danger ? 'error' : 'primary'} />
      <View style={{ flex: 1 }}>
        <AppText variant="label" color={danger ? palette.error : palette.text}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" color={palette.muted}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={16} color={palette.muted} />
    </Pressable>
  );
}

const PERMISSION_ICONS: Record<PermissionKey, React.ComponentProps<typeof Ionicons>['name']> = {
  camera: 'camera-outline',
  photos: 'images-outline',
  location: 'navigate-outline',
  backgroundLocation: 'trail-sign-outline',
  notifications: 'notifications-outline',
  sms: 'chatbox-outline',
  biometrics: 'finger-print-outline',
};

const PERMISSION_LABELS: Record<PermissionStatus, string> = {
  granted: 'AUTORISÉ',
  denied: 'À AUTORISER',
  blocked: 'BLOQUÉ',
  not_required: 'SANS OBJET',
  unsupported: 'INDISPONIBLE',
};

function PermissionRow({
  item,
  busy,
  onAsk,
}: {
  item: PermissionState;
  busy: boolean;
  onAsk: () => void;
}) {
  const { palette } = useApp();
  const ok = item.status === 'granted' || item.status === 'not_required';
  const color = ok
    ? palette.primary
    : item.status === 'blocked' || item.status === 'unsupported'
      ? palette.error
      : palette.muted;

  return (
    <Pressable
      onPress={onAsk}
      accessibilityRole="button"
      accessibilityLabel={`${item.label} : ${item.detail}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 10,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <IconTile name={PERMISSION_ICONS[item.key]} size={38} tone={ok ? 'primary' : 'error'} />
      <View style={{ flex: 1 }}>
        <AppText variant="label">{item.label}</AppText>
        <AppText variant="caption" color={palette.muted}>
          {item.detail}
        </AppText>
      </View>
      {busy ? (
        <ActivityIndicator size="small" color={palette.primary} />
      ) : (
        <Badge label={PERMISSION_LABELS[item.status]} color={color} />
      )}
    </Pressable>
  );
}

/**
 * Android n'accorde rien par défaut : caméra, position et SMS sont des
 * autorisations d'exécution. Cette liste montre l'état réel, permet de
 * redemander, et envoie vers les réglages quand Android ne redemandera plus.
 */
function PermissionsPanel() {
  const { palette } = useApp();
  const [items, setItems] = useState<PermissionState[] | null>(null);
  const [busy, setBusy] = useState<PermissionKey | null>(null);

  const refresh = useCallback(async () => {
    try {
      setItems(await readAllPermissions());
    } catch {
      setItems([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const ask = async (key: PermissionKey) => {
    setBusy(key);
    try {
      const status = await requestPermission(key);
      if (status === 'denied' || status === 'blocked') {
        explainDenied(key, status === 'blocked');
      }
      // Preuve immédiate que le canal Android fonctionne : une alerte arrive
      // même si l'utilisatrice n'est pas dans l'écran des zones.
      if (key === 'notifications' && status === 'granted') {
        void notifyNow('Alertes SEYLI activées', 'Tu seras prévenue dès qu’une zone à risque est traversée.');
      }
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <BentoPanel contentStyle={{ gap: 6 }}>
      <SectionTitle title="Autorisations Android" />
      <AppText variant="caption" color={palette.muted}>
        Caméra, photos, position et SMS sont des accès que le téléphone doit autoriser. Appuie sur
        une ligne pour demander l’accès ; si Android ne redemande plus, SEYLI t’envoie vers ses
        réglages.
      </AppText>
      {items === null ? (
        <View style={{ gap: 12, paddingVertical: 10 }}>
          <Skeleton height={36} radius={12} />
          <Skeleton height={36} radius={12} />
          <Skeleton height={36} radius={12} />
        </View>
      ) : (
        items.map((item) => (
          <PermissionRow
            key={item.key}
            item={item}
            busy={busy === item.key}
            onAsk={() => void ask(item.key)}
          />
        ))
      )}
      <Btn label="Actualiser l’état" variant="ghost" onPress={() => void refresh()} />
    </BentoPanel>
  );
}

export default function SettingsScreen() {
  const { palette, state, set, endSession, clearAll } = useApp();
  const nav = useNav();

  const themeOptions: { key: ThemeMode; label: string }[] = [
    { key: 'system', label: 'Auto' },
    { key: 'light', label: 'Clair' },
    { key: 'dark', label: 'Sombre' },
  ];

  return (
    <BentoScreen>
      <BentoPanel contentStyle={{ gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <LinearGradient
            colors={[palette.primary, palette.primaryDeep]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              width: 54,
              height: 54,
              borderRadius: radius.md,
              alignItems: 'center',
              justifyContent: 'center',
              shadowColor: palette.primaryDeep,
              shadowOpacity: 0.28,
              shadowRadius: 14,
              shadowOffset: { width: 0, height: 7 },
              elevation: 4,
            }}
          >
            <AppText variant="h3" color={palette.onPrimary}>
              {state.alias.slice(0, 1).toUpperCase()}
            </AppText>
          </LinearGradient>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="title">{state.alias}</AppText>
            <AppText variant="mono" color={palette.muted}>
              {state.sessionId}
            </AppText>
          </View>
          <Badge label="LOCAL" color={palette.severity.LOW} />
        </View>
        <Divider />
        <AppText variant="micro" color={palette.muted}>
          APPARENCE
        </AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {themeOptions.map((option) => (
            <Chip
              key={option.key}
              label={option.label}
              active={state.themeMode === option.key}
              onPress={() => set('themeMode', option.key)}
            />
          ))}
        </View>
      </BentoPanel>

      <BentoPanel contentStyle={{ gap: 6 }}>
        <SectionTitle title="Configuration" />
        <Row
          icon="key-outline"
          title="Clé API IA"
          subtitle={
            state.geminiKey.trim()
              ? 'Connectée — analyses Gemini avec ta propre clé'
              : 'Non connectée — analyse locale uniquement'
          }
          onPress={() => nav.navigate('apikey')}
        />
        <Row
          icon="shield-half-outline"
          title="Confidentialité"
          subtitle="Pseudonyme, code, aperçus sensibles"
          onPress={() => nav.navigate('privacy')}
        />
        <Row
          icon="compass-outline"
          title="Guide d’action immédiate"
          subtitle={`${state.guideDone.length}/${GUIDE_STEPS.length} étapes complétées`}
          onPress={() => nav.navigate('guide')}
        />
        <Row
          icon="navigate-outline"
          title="Zones de sécurité"
          subtitle={`${state.zones.length} zone(s) configurée(s)`}
          onPress={() => nav.navigate('zones')}
        />
        <Row
          icon="chatbox-ellipses-outline"
          title="Filtre SMS"
          subtitle={`${state.sms.length} message(s) analysé(s)`}
          onPress={() => nav.navigate('sms')}
        />
        <Row
          icon="bar-chart-outline"
          title="Rapport mensuel"
          subtitle="Tendances, plateformes, auteurs"
          onPress={() => nav.navigate('insight')}
        />
      </BentoPanel>

      <BentoPanel contentStyle={{ gap: 10 }}>
        <SectionTitle title="Tes données locales" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Badge label={`${state.evidences.length} preuves`} color={palette.primary} />
          <Badge label={`${state.contacts.length} proches`} color={palette.secondary} />
          <Badge label={`${state.moods.length} humeurs`} color={palette.tertiary} />
          <Badge label={`${state.places.length} lieux`} color={palette.muted} />
          <Badge label={`${state.zones.length} zones`} color={palette.severity.LOW} />
        </View>
        <AppText variant="caption" color={palette.muted}>
          Tout est stocké sur cet appareil. Aucun compte, aucun serveur SEYLI.
        </AppText>
      </BentoPanel>

      <PermissionsPanel />

      <BentoPanel contentStyle={{ gap: 8 }}>
        <SectionTitle title="Urgences Togo" />
        {EMERGENCY_NUMBERS.slice(0, 4).map((item) => (
          <Pressable
            key={item.number}
            onPress={() => dial(item.number)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5 }}
          >
            <Ionicons name="call-outline" size={16} color={palette.primary} />
            <AppText variant="caption" style={{ flex: 1 }}>
              {item.label}
            </AppText>
            <AppText variant="micro" color={palette.muted}>
              {item.number}
            </AppText>
          </Pressable>
                  ))}
      </BentoPanel>

      <BentoPanel contentStyle={{ gap: 4 }}>
        <SectionTitle title="Session & données" />
        <Row
          icon="log-out-outline"
          title="Changer de session"
          subtitle="Revenir à l’écran de démarrage"
          onPress={() =>
            Alert.alert('Changer de session ?', 'Tes données locales resteront enregistrées.', [
              { text: 'Annuler', style: 'cancel' },
              { text: 'Continuer', onPress: endSession },
            ])
          }
        />
        <Row
          icon="trash-outline"
          title="Effacer toutes les données"
          subtitle="Preuves, contacts, zones, messages…"
          danger
          onPress={() =>
            Alert.alert(
              'Tout effacer ?',
              'Cette action supprime définitivement tes preuves, contacts, humeurs, lieux, SMS et zones de cet appareil.',
              [
                { text: 'Annuler', style: 'cancel' },
                {
                  text: 'Tout effacer',
                  style: 'destructive',
                  onPress: async () => {
                    await clearAll();
                  },
                },
              ]
            )
          }
        />
      </BentoPanel>

      <BentoPanel tone="soft" contentStyle={{ gap: 8 }}>
        <AppText variant="label">SEYLI · Secure Your Life · Togo</AppText>
        <AppText variant="caption" color={palette.muted}>
          Version 1.1.0 — application Android signée. Le suivi des zones continue écran éteint
          (notification permanente) ; les preuves restent sur ton téléphone.
        </AppText>
        <AppText variant="caption" color={palette.muted}>
          Allô 1011 (gratuit 24h/24) • 3018 • ANCy +228 97 52 58 58
        </AppText>
      </BentoPanel>
    </BentoScreen>
  );
}
