import { useMemo, useState } from "react";
import {
  AccessibilityInfo,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  useMutation,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";

import { queryKeys } from "../../../../shared/api/queryKeys";
import { copy } from "../../../../shared/strings";
import { useTheme } from "../../../../shared/theme/ThemeProvider";
import type { Palette } from "../../../../shared/theme/palette";
import {
  episodeNote,
  invalidateSeries,
  isSamePosition,
  pickerState,
  type SeriesTracking,
} from "../../../../shared/tracking";
import type { Details } from "../../../../shared/types/release";
import { MotionPressable } from "../../../../shared/ui/MotionPressable";
import { useToast } from "../../../../shared/ui/Toast";
import { updateSeriesTracking, type TrackingWrite } from "../../api/episodes";

const text = copy.tracking;

type Props = {
  seasons: NonNullable<Details["seasons"]>;
  tmdbId: number;
  userId: string;
};

export function TrackingPanel({
  query,
  ...props
}: Props & { query: UseQueryResult<SeriesTracking | null> }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (query.data === null) return null;
  if (query.data) return <Panel tracking={query.data} {...props} />;
  return (
    <View style={styles.panel}>
      {query.isError ? (
        <>
          <Text style={styles.note}>{text.loadError}</Text>
          <MotionPressable
            style={styles.button}
            disabled={query.isFetching}
            onPress={() => void query.refetch()}
          >
            <Text style={styles.buttonText}>{text.retry}</Text>
          </MotionPressable>
        </>
      ) : (
        <Text style={styles.note}>{text.loading}</Text>
      )}
    </View>
  );
}

function Panel({
  tracking,
  seasons,
  tmdbId,
  userId,
}: Props & { tracking: SeriesTracking }) {
  const client = useQueryClient();
  const { showToast } = useToast();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [draft, setDraft] = useState<{
    season: number;
    episode: number;
  } | null>(null);
  const [sheet, setSheet] = useState<"season" | "episode" | null>(null);
  const mutation = useMutation({
    // Offline must fail visibly, not queue the write for later.
    networkMode: "always",
    mutationFn: (write: TrackingWrite) => updateSeriesTracking(tmdbId, write),
    onError: () => showToast(text.saveError),
    onSuccess: async (saved) => {
      client.setQueryData(queryKeys.seriesTracking(userId, tmdbId), saved);
      setDraft(null);
      AccessibilityInfo.announceForAccessibility(text.saved);
      await invalidateSeries(client, userId, tmdbId);
    },
  });
  const busy = mutation.isPending;

  const { seasonNumber, episodeNumber } = tracking;
  const hasPosition = seasonNumber !== undefined && episodeNumber !== undefined;
  const { selected, options, episodeCount } = pickerState(
    tracking,
    seasons,
    draft,
  );
  const unchanged =
    tracking.inProgress &&
    isSamePosition(
      { seasonNumber: selected.season, episodeNumber: selected.episode },
      tracking,
    );
  const seasonName = (number: number) =>
    options.find((s) => s.seasonNumber === number)?.name ||
    `${text.season} ${number}`;
  const note = episodeNote(tracking);

  return (
    <View style={styles.panel}>
      {tracking.inProgress ? (
        <>
          {hasPosition ? (
            <View>
              <Text style={styles.note}>{text.currentEpisode}</Text>
              <Text style={styles.position}>
                {text.position(seasonNumber, episodeNumber)}
              </Text>
              {/* The rewatch note is already the second chip below. */}
              {note !== text.rewatch ? (
                <Text style={styles.note}>{note}</Text>
              ) : null}
            </View>
          ) : null}
          <View style={styles.group}>
            <View style={styles.row}>
              <Text style={styles.chip}>{text.watching}</Text>
              {tracking.rewatch ? (
                <Text style={styles.chip}>{text.rewatch}</Text>
              ) : null}
            </View>
            <Text style={styles.note}>{text.onHomeHint}</Text>
          </View>
        </>
      ) : (
        <View>
          <Text style={styles.position}>
            {tracking.completed ? text.completed : text.notWatching}
          </Text>
          {!tracking.completed && hasPosition ? (
            <Text style={styles.note}>
              {text.stoppedAt(seasonNumber, episodeNumber)}
            </Text>
          ) : null}
        </View>
      )}

      {seasons.length > 0 ? (
        <View style={styles.group}>
          <View style={styles.row}>
            <MotionPressable
              style={[styles.button, styles.picker]}
              disabled={busy}
              accessibilityLabel={`${text.season}: ${seasonName(selected.season)}`}
              onPress={() => setSheet("season")}
            >
              <Text style={styles.buttonText}>
                {seasonName(selected.season)}
              </Text>
            </MotionPressable>
            <MotionPressable
              style={[styles.button, styles.picker]}
              disabled={busy}
              accessibilityLabel={`${text.episode}: ${selected.episode}`}
              onPress={() => setSheet("episode")}
            >
              <Text style={styles.buttonText}>
                {text.episode} {selected.episode}
              </Text>
            </MotionPressable>
          </View>
          <MotionPressable
            style={styles.button}
            disabled={busy || unchanged}
            onPress={() =>
              mutation.mutate({
                seasonNumber: selected.season,
                episodeNumber: selected.episode,
              })
            }
          >
            <Text style={styles.buttonText}>{text.save}</Text>
          </MotionPressable>
          <Text style={styles.note}>{text.marksUnchangedHint}</Text>
        </View>
      ) : null}

      <View style={styles.group}>
        <MotionPressable
          style={styles.button}
          disabled={busy}
          onPress={() => mutation.mutate({ inProgress: !tracking.inProgress })}
        >
          <Text style={styles.buttonText}>
            {tracking.inProgress ? text.remove : text.add}
          </Text>
        </MotionPressable>
        {tracking.inProgress ? (
          <Text style={styles.note}>{text.marksKeptHint}</Text>
        ) : null}
      </View>
      {busy ? <Text style={styles.note}>{text.saving}</Text> : null}

      <Modal
        visible={sheet !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSheet(null)}
      >
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <Text style={styles.position}>
              {sheet === "season" ? text.season : text.episode}
            </Text>
            <ScrollView contentContainerStyle={styles.options}>
              {sheet === "season"
                ? options.map((season) => (
                    <Option
                      key={season.seasonNumber}
                      wide
                      label={seasonName(season.seasonNumber)}
                      selected={season.seasonNumber === selected.season}
                      onPress={() => {
                        if (season.seasonNumber !== selected.season)
                          setDraft({
                            season: season.seasonNumber,
                            episode: 1,
                          });
                        setSheet(null);
                      }}
                    />
                  ))
                : Array.from({ length: episodeCount }, (_, i) => i + 1).map(
                    (episode) => (
                      <Option
                        key={episode}
                        label={String(episode)}
                        selected={episode === selected.episode}
                        onPress={() => {
                          setDraft({ season: selected.season, episode });
                          setSheet(null);
                        }}
                      />
                    ),
                  )}
            </ScrollView>
            <MotionPressable
              style={styles.button}
              onPress={() => setSheet(null)}
            >
              <Text style={styles.buttonText}>Скасувати</Text>
            </MotionPressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function Option({
  label,
  selected,
  wide,
  onPress,
}: {
  label: string;
  selected: boolean;
  wide?: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <MotionPressable
      style={[
        styles.option,
        wide && styles.wide,
        selected && styles.optionActive,
      ]}
      accessibilityState={{ selected }}
      onPress={onPress}
    >
      <Text style={[styles.buttonText, selected && styles.activeText]}>
        {label}
      </Text>
    </MotionPressable>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    panel: {
      padding: 15,
      gap: 14,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.card,
    },
    group: { gap: 8 },
    row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    note: { color: c.textMuted, fontSize: 12, lineHeight: 17 },
    position: { color: c.text, fontSize: 19, fontWeight: "900" },
    chip: {
      color: c.text,
      fontWeight: "800",
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 99,
      overflow: "hidden",
      backgroundColor: c.accentSoft,
    },
    button: {
      minHeight: 44,
      paddingHorizontal: 13,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 13,
      backgroundColor: c.elevated,
    },
    picker: { flexGrow: 1 },
    buttonText: { color: c.text, fontWeight: "800" },
    backdrop: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0,0,0,.58)",
    },
    sheet: {
      maxHeight: "75%",
      padding: 20,
      paddingBottom: 36,
      gap: 18,
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
      backgroundColor: c.elevated,
    },
    options: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
    option: {
      width: 52,
      height: 52,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.card,
    },
    wide: { width: "100%" },
    optionActive: { backgroundColor: c.accent },
    activeText: { color: c.background },
  });
