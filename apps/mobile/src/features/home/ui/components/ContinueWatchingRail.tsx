import { useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  FlatList,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useRouter, type Href } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../../../../shared/api/queryKeys";
import { copy } from "../../../../shared/strings";
import { useTheme } from "../../../../shared/theme/ThemeProvider";
import type { Palette } from "../../../../shared/theme/palette";
import {
  canMarkEpisode,
  episodeNote,
  invalidateSeries,
} from "../../../../shared/tracking";
import { MotionPressable } from "../../../../shared/ui/MotionPressable";
import { useToast } from "../../../../shared/ui/Toast";
import { updateEpisodeProgress } from "../../../details/api/episodes";
import { getContinueWatching, type ContinueItem } from "../../api/personalHome";

const text = copy.tracking;

/** Every series the user has in progress; the API puts watchable ones first. */
export function ContinueWatchingRail({ userId }: { userId: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const router = useRouter();
  const client = useQueryClient();
  const { showToast } = useToast();
  const list = useRef<FlatList<ContinueItem>>(null);
  // Held here rather than in a card, which the list may unmount off screen.
  const [saving, setSaving] = useState<number[]>([]);
  const queryKey = queryKeys.continueWatching(userId);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => getContinueWatching(signal),
    staleTime: 60_000,
  });
  const mark = useMutation({
    // Offline must fail visibly, not queue the mark for later.
    networkMode: "always",
    mutationFn: (item: ContinueItem) =>
      updateEpisodeProgress(item.tmdbId, {
        seasonNumber: item.seasonNumber,
        episodeNumber: item.episodeNumber,
        watched: true,
      }),
    onError: () => showToast(text.saveError),
    // Awaited, so the button stays busy until the card shows the new episode.
    onSuccess: async (_, item) => {
      await invalidateSeries(client, userId, item.tmdbId);
      const title = item.title || text.untitled;
      const stays = client
        .getQueryData<ContinueItem[]>(queryKey)
        ?.some((other) => other.tmdbId === item.tmdbId);
      AccessibilityInfo.announceForAccessibility(
        stays
          ? text.announceMarked(title, item.seasonNumber, item.episodeNumber)
          : text.announceCompleted(title),
      );
      list.current?.scrollToOffset({ offset: 0, animated: false });
    },
    onSettled: (_, __, item) =>
      setSaving((ids) => ids.filter((id) => id !== item.tmdbId)),
  });

  const items = query.data ?? [];
  const failed =
    !query.data &&
    (query.isError || (query.errorUpdateCount > 0 && query.isFetching));
  if (!items.length && !failed) return null;

  const renderCard = ({ item }: { item: ContinueItem }) => {
    const title = item.title || text.untitled;
    const note = episodeNote(item);
    const busy = saving.includes(item.tmdbId);
    return (
      <View style={styles.card}>
        <MotionPressable
          style={styles.open}
          accessibilityLabel={`${title}, ${text.season.toLowerCase()} ${item.seasonNumber}, ${text.episode.toLowerCase()} ${item.episodeNumber}, ${note}`}
          onPress={() => router.push(`/title/tv/${item.tmdbId}` as Href)}
        >
          {item.posterUrl ? (
            <Image
              source={{ uri: item.posterUrl }}
              style={styles.poster}
              contentFit="cover"
              transition={220}
              cachePolicy="memory-disk"
            />
          ) : (
            <View style={[styles.poster, styles.placeholder]}>
              <Ionicons name="tv-outline" size={20} color={colors.textMuted} />
            </View>
          )}
          <View style={styles.grow}>
            <Text numberOfLines={1} style={styles.itemTitle}>
              {title}
            </Text>
            <Text style={styles.meta}>
              S{item.seasonNumber} · E{item.episodeNumber}
            </Text>
            <Text style={styles.meta}>{note}</Text>
          </View>
        </MotionPressable>
        {canMarkEpisode(item) ? (
          <MotionPressable
            style={styles.button}
            disabled={busy}
            accessibilityLabel={
              busy
                ? undefined
                : text.markLabel(title, item.seasonNumber, item.episodeNumber)
            }
            onPress={() => {
              setSaving((ids) => [...ids, item.tmdbId]);
              mark.mutate(item);
            }}
          >
            <Text style={styles.buttonText}>
              {busy ? text.saving : text.markWatched}
            </Text>
          </MotionPressable>
        ) : null}
      </View>
    );
  };

  return (
    <View>
      <Text style={styles.sectionTitle}>Продовжити перегляд</Text>
      {failed ? (
        <View style={styles.failed}>
          <Text style={styles.meta}>{text.loadListError}</Text>
          <MotionPressable
            style={styles.button}
            disabled={query.isFetching}
            onPress={() => void query.refetch()}
          >
            <Text style={styles.buttonText}>{text.retry}</Text>
          </MotionPressable>
        </View>
      ) : (
        <FlatList
          ref={list}
          horizontal
          data={items}
          extraData={saving}
          keyExtractor={(item) => String(item.tmdbId)}
          renderItem={renderCard}
          contentContainerStyle={styles.rail}
          showsHorizontalScrollIndicator={false}
        />
      )}
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    sectionTitle: {
      color: c.text,
      fontSize: 22,
      fontWeight: "900",
      marginBottom: 10,
    },
    rail: { gap: 8 },
    card: {
      width: 260,
      padding: 8,
      gap: 8,
      borderRadius: 18,
      backgroundColor: c.card,
    },
    open: {
      minHeight: 56,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    poster: { width: 42, height: 56, borderRadius: 10 },
    placeholder: {
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.elevated,
    },
    grow: { flex: 1 },
    itemTitle: { color: c.text, fontWeight: "800" },
    meta: { color: c.textMuted, fontSize: 12, lineHeight: 17, marginTop: 3 },
    failed: { gap: 8 },
    button: {
      minHeight: 44,
      paddingHorizontal: 15,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 14,
      backgroundColor: c.accent,
    },
    buttonText: { color: c.background, fontWeight: "900" },
  });
