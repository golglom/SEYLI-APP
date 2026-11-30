import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  type DimensionValue,
  type StyleProp,
  Text,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native';
import { useReduceMotion } from '../lib/a11y';
import { useApp } from '../store';

/**
 * Kit d'animation natif.
 *
 * Magic UI et Vengeance UI sont des bibliothèques **web** (React DOM + Tailwind +
 * Motion) : aucun port React Native officiel n'existe, et leurs composants
 * reposent sur le DOM (`<div>`, CSS, variables `--`). On ne peut donc pas les
 * installer ici. Ce fichier rejoue leurs effets avec l'API `Animated` de React
 * Native, qui est déjà dans le binaire — pas de nouvelle dépendance native, donc
 * pas de rebuild cassé :
 *
 * - `FadeIn`      → « Blur Fade »
 * - `PulseRing`   → « Pulsating Button » / « Ripple »
 * - `Shimmer`     → « Shimmer Button » / « Shine Border »
 * - `Skeleton`    → « Skeleton »
 * - `LoadingDots` → « Dot Pattern » (chargement)
 * - `NumberTicker`→ « Number Ticker »
 *
 * Tous respectent « Réduire les animations » d'Android : l'effet est alors
 * remplacé par l'état final, sans mouvement.
 */

const EASE_OUT = Easing.out(Easing.cubic);

/** « Blur Fade » : apparition par fondu + léger soulèvement. */
export function FadeIn({
  children,
  delay = 0,
  duration = 420,
  offset = 14,
  style,
}: {
  children?: React.ReactNode;
  delay?: number;
  duration?: number;
  offset?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReduceMotion();
  const progress = useRef(new Animated.Value(reduce ? 1 : 0)).current;

  useEffect(() => {
    if (reduce) {
      progress.setValue(1);
      return;
    }
    progress.setValue(0);
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration,
      delay,
      easing: EASE_OUT,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [delay, duration, progress, reduce]);

  return (
    <Animated.View
      style={[
        {
          opacity: progress,
          transform: [
            { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [offset, 0] }) },
            { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.985, 1] }) },
          ],
        },
        style,
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** Anneaux qui respirent derrière une icône (verrou, bouclier, SOS). */
export function PulseRing({
  size = 130,
  color,
  rings = 2,
  duration = 2200,
}: {
  size?: number;
  color: string;
  rings?: number;
  duration?: number;
}) {
  const reduce = useReduceMotion();
  const values = useRef(
    Array.from({ length: rings }, () => new Animated.Value(0))
  ).current;

  useEffect(() => {
    if (reduce) {
      values.forEach((value) => value.setValue(1));
      return;
    }
    const animations = values.map((value, index) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay((index * duration) / rings),
          Animated.timing(value, {
            toValue: 1,
            duration,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
        ])
      )
    );
    animations.forEach((animation) => animation.start());
    return () => animations.forEach((animation) => animation.stop());
  }, [duration, reduce, rings, values]);

  if (reduce) return null;

  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {values.map((value, index) => (
        <Animated.View
          key={index}
          style={{
            position: 'absolute',
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: 2,
            borderColor: color,
            opacity: value.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }),
            transform: [
              { scale: value.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1.08] }) },
            ],
          }}
        />
      ))}
    </View>
  );
}

/** Bande lumineuse qui traverse son conteneur (bouton ou bordure). */
export function Shimmer({
  color = '#FFFFFF55',
  duration = 1800,
  style,
}: {
  color?: string;
  duration?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReduceMotion();
  const progress = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (reduce || width === 0) return;
    progress.setValue(0);
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(progress, {
          toValue: 1,
          duration,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.delay(600),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [duration, progress, reduce, width]);

  if (reduce) return null;

  return (
    <View
      pointerEvents="none"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, overflow: 'hidden' }, style]}
    >
      {width > 0 ? (
        <Animated.View
          style={{
            position: 'absolute',
            top: -20,
            bottom: -20,
            width: width * 0.45,
            opacity: 0.9,
            transform: [
              {
                translateX: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [-width * 0.6, width * 1.1],
                }),
              },
              { skewX: '-18deg' },
            ],
          }}
        >
          <LinearGradient
            colors={['transparent', color, 'transparent']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ flex: 1 }}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** Bloc de chargement qui pulse, à la place d'un contenu pas encore prêt. */
export function Skeleton({
  width = '100%',
  height = 14,
  radius = 8,
  color,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  radius?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { palette } = useApp();
  const reduce = useReduceMotion();
  const pulse = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    if (reduce) {
      pulse.setValue(0.5);
      return;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.85,
          duration: 780,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 780,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [pulse, reduce]);

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          width,
          height,
          borderRadius: radius,
          backgroundColor: color ?? palette.surfaceAlt,
          opacity: pulse,
        },
        style,
      ]}
    />
  );
}

/** Trois points qui respirent, pour les attentes courtes. */
export function LoadingDots({ color, size = 7 }: { color: string; size?: number }) {
  const reduce = useReduceMotion();
  const values = useRef([new Animated.Value(0.25), new Animated.Value(0.25), new Animated.Value(0.25)])
    .current;

  useEffect(() => {
    if (reduce) {
      values.forEach((value) => value.setValue(0.7));
      return;
    }
    const animations = values.map((value, index) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(index * 160),
          Animated.timing(value, { toValue: 1, duration: 320, useNativeDriver: true }),
          Animated.timing(value, { toValue: 0.25, duration: 320, useNativeDriver: true }),
          Animated.delay((2 - index) * 160),
        ])
      )
    );
    animations.forEach((animation) => animation.start());
    return () => animations.forEach((animation) => animation.stop());
  }, [reduce, values]);

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
    >
      {values.map((value, index) => (
        <Animated.View
          key={index}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            opacity: reduce ? 0.7 : value,
            transform: [{ scale: reduce ? 1 : value.interpolate({ inputRange: [0.25, 1], outputRange: [0.85, 1.15] }) }],
          }}
        />
      ))}
    </View>
  );
}

/** Compteur qui monte jusqu'à sa valeur (statistiques, score). */
export function NumberTicker({
  value,
  duration = 900,
  style,
  suffix = '',
}: {
  value: number;
  duration?: number;
  style?: StyleProp<TextStyle>;
  suffix?: string;
}) {
  const reduce = useReduceMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduce) {
      setShown(value);
      return;
    }
    const listener = progress.addListener(({ value: current }) => setShown(Math.round(current)));
    progress.setValue(0);
    Animated.timing(progress, {
      toValue: value,
      duration,
      easing: EASE_OUT,
      // La valeur pilote du texte : le pont JS est nécessaire, pas de driver natif.
      useNativeDriver: false,
    }).start();
    return () => progress.removeListener(listener);
  }, [duration, progress, reduce, value]);

  return (
    <Text accessibilityLabel={`${value}${suffix}`} style={style}>
      {shown}
      {suffix}
    </Text>
  );
}
