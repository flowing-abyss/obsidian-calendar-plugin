// Exercise the same patched Svelte components and event handlers that Obsidian loads.
jest.mock("obsidian", () => {
  class Component {
    constructor(app) {
      this.app = app;
      this.contentEl = document.createElement("div");
    }
    register() {}
    registerEvent() {}
    registerView(_, factory) { this.createView = factory; }
    addCommand() {}
    addSettingTab() {}
    loadData() { return { showWeeklyNote: true, showQuarter: true, weekStart: "monday" }; }
    saveData() {}
  }
  return {
    Plugin: Component, ItemView: Component, Modal: Component, PluginSettingTab: Component,
    TFile: class {}, Vault: { recurseChildren: (files, fn) => files.forEach(fn) },
    normalizePath: path => path, parseFrontMatterTags: () => [],
  };
}, { virtual: true });

const moment = require("moment");
const { TFile } = require("obsidian");
const Calendar = require("./main");
const settle = () => new Promise(resolve => setImmediate(resolve));

let view, events, file, app, checked, day, cells, heartbeat;
beforeEach(async () => {
  jest.spyOn(window, "setInterval").mockImplementation(fn => { heartbeat = fn; return 42; });
  window.moment = moment;
  moment.now = () => +new Date(2026, 11, 31, 23, 59);
  events = {};
  const on = (name, fn) => { events[name] = fn; };
  checked = false;
  file = Object.assign(new TFile(), { path: "daily/2026-12-31.md", basename: "2026-12-31" });
  app = window.app = {
    vault: {
      on, cachedRead: jest.fn(async () => "text"),
      getAbstractFileByPath: folder => folder === "daily" && file.path.startsWith("daily/") ? [file] : [],
    },
    metadataCache: { on, getFileCache: () => ({ frontmatter: { reviewed: checked } }) },
    workspace: {
      on, trigger: jest.fn(), layoutReady: true,
      getLeavesOfType: () => [{}], getActiveFile: () => null,
    },
    internalPlugins: { getPluginById: () => ({ instance: { options: { folder: "daily" } } }) },
    plugins: { getPlugin: () => null },
  };
  const plugin = new Calendar(app);
  await plugin.onload();
  view = plugin.createView(app);
  await view.onOpen();
  await settle();
  cells = () => Array.from(view.contentEl.querySelectorAll(".day, .week-num"));
  day = view.contentEl.querySelector(".day.today");
});

afterEach(async () => {
  await view.onClose();
  jest.restoreAllMocks();
});

test("opening notes and idle minute ticks preserve the grid without rereading notes", async () => {
  const initial = cells();
  expect(initial).toHaveLength(48);
  expect(day.dataset.reviewed).toBe("false");
  app.vault.cachedRead.mockClear();
  expect(app.workspace.trigger).toHaveBeenCalledWith("calendar:open", expect.any(Array));
  app.workspace.getActiveFile = () => file;
  events["file-open"](file);
  heartbeat();
  await settle();
  expect(day.classList.contains("active")).toBe(true);
  expect(cells()).toHaveLength(initial.length);
  expect(cells().every((cell, i) => cell === initial[i])).toBe(true);
  expect(app.vault.cachedRead).not.toHaveBeenCalled();
});

test("a delayed refresh keeps each date mounted and cannot undo newer metadata", async () => {
  const initial = cells();
  let resolve;
  app.vault.cachedRead.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  events.changed(file);
  await settle();
  expect(cells()).toHaveLength(48);
  expect(day.dataset.reviewed).toBe("false");
  checked = true;
  events.changed(file);
  await settle();
  expect(day.dataset.reviewed).toBe("true");
  resolve("old");
  await settle();
  expect(day.dataset.reviewed).toBe("true");
  expect(cells()).toHaveLength(initial.length);
  expect(cells().every((cell, i) => cell === initial[i])).toBe(true);
});

test("moving a dated note out of the configured folder clears its marker", async () => {
  const oldPath = file.path;
  file.path = "other/2026-12-31.md";
  events.rename(file, oldPath);
  await settle();
  expect(day.hasAttribute("data-reviewed")).toBe(false);
  expect(day.classList.contains("has-note")).toBe(false);
});

test("midnight follows the current month across the year boundary", async () => {
  moment.now = () => +new Date(2027, 0, 1);
  heartbeat();
  await settle();
  expect(view.contentEl.querySelector(".month").textContent).toBe("Jan");
  expect(view.contentEl.querySelector(".year").textContent).toBe("2027");
  expect(view.contentEl.querySelector(".day.today").textContent.trim()).toBe("1");
});

test("midnight does not move a user browsing an earlier month", async () => {
  view.contentEl.querySelector(".arrow").click();
  await settle();
  moment.now = () => +new Date(2027, 0, 1);
  heartbeat();
  await settle();
  expect(view.contentEl.querySelector(".month").textContent).toBe("Nov");
});

test.each(["Default", { id: "Default" }])("legacy settings and calendar sets with active set %j", async (activeSet) => {
  const config = { folder: "different", enabled: true };
  const periodic = { settings: { daily: config } };
  app.plugins.getPlugin = id => id === "periodic-notes" ? periodic : null;
  events["periodic-notes:settings-updated"]();
  await settle();
  expect(day.classList.contains("has-note")).toBe(false);
  periodic.calendarSetManager = {
    getActiveSet: () => activeSet,
    getActiveConfig: unit => unit === "day" ? { ...config, folder: "daily" } : null,
  };
  events["periodic-notes:settings-updated"]();
  await settle();
  expect(day.classList.contains("has-note")).toBe(true);
});

test("period markers follow the visible year and update without reopening the calendar", async () => {
  const settings = {
    monthly: { enabled: true, folder: "months", format: "YYYY-MM" },
    quarterly: { enabled: true, folder: "quarters", format: "YYYY-[Q]Q" },
    yearly: { enabled: true, folder: "years", format: "YYYY" },
  };
  const notes = [];
  app.plugins.getPlugin = id => id === "periodic-notes" ? { settings } : null;
  const original = app.vault.getAbstractFileByPath;
  app.vault.getAbstractFileByPath = folder => [
    ...original(folder), ...notes.filter(n => n.path.startsWith(folder + "/")),
  ];
  const markers = () => Array.from(view.contentEl.querySelectorAll(".nav .has-note"), el => el.textContent);
  events["periodic-notes:settings-updated"]();
  await settle();
  expect(markers()).toEqual([]);
  for (const [folder, basename] of [["months", "2026-12"], ["quarters", "2026-Q2"], ["years", "2026"], ["quarters", "2027-Q1"]]) {
    const note = Object.assign(new TFile(), { basename, path: folder + "/" + basename + ".md" });
    notes.push(note);
    events.create(note);
  }
  await settle();
  expect(markers()).toEqual(["Dec", "2026", "Q2"]);
  expect(view.contentEl.querySelector(".quarter.active").textContent).toBe("Q4");

  const openFile = jest.fn();
  app.workspace.getUnpinnedLeaf = () => ({ openFile });
  app.workspace.setActiveLeaf = jest.fn();
  view.contentEl.querySelectorAll(".nav .has-note").forEach(el => el.click());
  await settle();
  expect(openFile.mock.calls.map(([note]) => note.basename)).toEqual(["2026-12", "2026", "2026-Q2"]);

  view.contentEl.querySelector(".arrow.right").click();
  await settle();
  expect(markers()).toEqual(["Q1"]);
  events.delete(notes.pop());
  await settle();
  expect(markers()).toEqual([]);
});
