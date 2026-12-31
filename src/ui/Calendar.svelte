<svelte:options immutable />

<script lang="ts">
  import type { Moment } from "moment";
  import type { ICalendarSource } from "obsidian-calendar-ui";
  // Compile the patched Svelte source, not the prebuilt UI with an empty pending slot.
  import CalendarBase from "obsidian-calendar-ui/src/components/Calendar.svelte";
  import { configureGlobalMomentLocale } from "obsidian-calendar-ui/src/localization";
  import { getMonthlyNote, getQuarterlyNote, getYearlyNote } from "obsidian-daily-notes-interface";
  import { onDestroy } from "svelte";

  import type { ISettings } from "src/settings";
  import { activeFile, dailyNotes, monthlyNotes, quarterlyNotes, settings, weeklyNotes, yearlyNotes } from "./stores";

  let today: Moment;

  $: today = applySettings($settings);

  export let displayedMonth: Moment = undefined;
  export let sources: ICalendarSource[];
  export let onHoverDay: (date: Moment, targetEl: EventTarget) => boolean;
  export let onHoverWeek: (date: Moment, targetEl: EventTarget) => boolean;
  export let onClickDay: (date: Moment, isMetaPressed: boolean) => boolean;
  export let onClickWeek: (date: Moment, isMetaPressed: boolean) => boolean;
  export let onClickMonth: (date: Moment, isMetaPressed: boolean) => boolean;
  export let onClickYear: (date: Moment, isMetaPressed: boolean) => boolean;
  export let onClickQuarter: (date: Moment, isMetaPressed: boolean) => boolean;
 
  export let onContextMenuDay: (date: Moment, event: MouseEvent) => boolean;
  export let onContextMenuWeek: (date: Moment, event: MouseEvent) => boolean;

  // The child binds displayedMonth after its first render. Use the existing note indexes.
  $: month = displayedMonth ?? today;
  $: periodNotes = {
    month: !!getMonthlyNote(month, $monthlyNotes),
    year: !!getYearlyNote(month, $yearlyNotes),
    quarters: $settings.showQuarter
      ? [1, 2, 3, 4].map((q) =>
          !!getQuarterlyNote(month.clone().quarter(q), $quarterlyNotes)
        )
      : [],
  };

  export function tick() {
    const now = window.moment();
    if (!now.isSame(today, "month") && displayedMonth.isSame(today, "month")) {
      displayedMonth = now;
    }
    today = now;
  }

  function applySettings(settings: ISettings) {
    const locale = configureGlobalMomentLocale(settings.localeOverride, settings.weekStart);
    // Moment can mutate the same locale object when the first weekday changes.
    // Give the grid a fresh date without losing the month being browsed.
    if (displayedMonth) displayedMonth = displayedMonth.clone().locale(locale);
    activeFile.setFile(window.app.workspace.getActiveFile());
    dailyNotes.reindex();
    weeklyNotes.reindex();
    monthlyNotes.reindex();
    yearlyNotes.reindex();
    quarterlyNotes.reindex();
    return window.moment();
  }

  // 1 minute heartbeat to keep `today` reflecting the current day
  const heartbeat = setInterval(() => {
    if (!window.moment().isSame(today, "day")) tick();
  }, 60_000);

  onDestroy(() => {
    clearInterval(heartbeat);
  });
</script>

<CalendarBase
  {sources}
  {periodNotes}
  {today}
  {onHoverDay}
  {onHoverWeek}
  {onContextMenuDay}
  {onContextMenuWeek}
  {onClickDay}
  {onClickWeek}
  {onClickMonth}
  {onClickYear}
  {onClickQuarter}
  bind:displayedMonth
  localeData={today.localeData()}
  selectedId={$activeFile}
  showWeekNums={$settings.showWeeklyNote}
  showWeekNumsRight={$settings.showWeeklyNoteRight}
  quarterVisible={$settings.showQuarter}
/>
