import { test } from "node:test";
import assert from "node:assert/strict";
import { MODULE_ID } from "../src/types.ts";

type Listener = (...args: any[]) => void;
const hooks: Record<string, Listener[]> = {};
const registeredSettings: Record<string, any> = {};
const settingValues: Record<string, any> = {};
const notifications: { level: string; message: string }[] = [];

class FakeButton {
  type = "";
  dataset: Record<string, string> = {};
  className = "";
  title = "";
  innerHTML = "";
  addEventListener() {}
}

class FakeElement {
  children: FakeButton[] = [];
  querySelector(selector: string) {
    if (selector === ".header-actions") return this;
    if (selector.includes("data-module")) return this.children.find(c => c.dataset.module === MODULE_ID) ?? null;
    return null;
  }
  append(child: FakeButton) { this.children.push(child); }
}

Object.assign(globalThis, {
  HTMLElement: FakeElement,
  document: { createElement: () => new FakeButton() },
  Hooks: {
    once: (name: string, fn: Listener) => { (hooks[name] ??= []).push(fn); },
    on: (name: string, fn: Listener) => { (hooks[name] ??= []).push(fn); },
  },
  ui: {
    actors: { render() {} },
    notifications: {
      info: (message: string) => notifications.push({ level: "info", message }),
      warn: (message: string) => notifications.push({ level: "warn", message }),
      error: (message: string) => notifications.push({ level: "error", message }),
    },
  },
  foundry: {
    applications: { api: { ApplicationV2: class { async render() {} } } },
    utils: { randomID: () => "id", isNewerVersion: () => false },
  },
  CONFIG: { DH: { DOMAIN: { allDomains: () => ({}) } }, Actor: { documentClass: class {} } },
  game: {
    system: { id: "daggerheart", version: "2.10.2", settings: { automation: { levelupAuto: true }, homebrew: { maxLoadout: 5 } } },
    user: { isGM: true },
    modules: { get: () => ({ version: "test", api: undefined }) },
    i18n: { localize: (key: string) => key },
    settings: {
      register: (mod: string, key: string, config: any) => {
        registeredSettings[`${mod}.${key}`] = config;
        if (!(`${mod}.${key}` in settingValues)) settingValues[`${mod}.${key}`] = config.default;
      },
      get: (mod: string, key: string) => settingValues[`${mod}.${key}`],
      set: async (mod: string, key: string, value: any) => { settingValues[`${mod}.${key}`] = value; },
    },
  },
});

await import("../src/module.ts");

function runHook(name: string, ...args: any[]) {
  for (const fn of hooks[name] ?? []) fn(...args);
}

test("First-run notice fires once for a GM in Daggerheart, never repeats, and stays silent for players", () => {
  notifications.length = 0;
  for (const k of Object.keys(settingValues)) delete settingValues[k];

  runHook("init");
  assert.ok(registeredSettings[`${MODULE_ID}.firstRunNoticeShown`], "expected client first-run setting to be registered");
  assert.equal(registeredSettings[`${MODULE_ID}.firstRunNoticeShown`].scope, "client");
  assert.equal(registeredSettings[`${MODULE_ID}.firstRunNoticeShown`].config, false);

  // Non-Daggerheart system stays silent and injects no button.
  (globalThis as any).game.system.id = "other-system";
  runHook("ready");
  assert.equal(notifications.length, 0);
  const nonDaggerheartRoot = new FakeElement();
  runHook("renderActorDirectory", {}, nonDaggerheartRoot);
  assert.equal(nonDaggerheartRoot.children.length, 0);
  (globalThis as any).game.system.id = "daggerheart";

  // Non-GM player sees nothing.
  (globalThis as any).game.user.isGM = false;
  runHook("ready");
  assert.equal(notifications.length, 0);

  // GM sees the first-run notice once.
  (globalThis as any).game.user.isGM = true;
  runHook("ready");
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].level, "info");
  assert.match(notifications[0].message, /Actors sidebar/i);
  assert.match(notifications[0].message, /Import Demiplane PDF/);
  assert.match(notifications[0].message, /Demiplane Daggerheart character sheet PDF/i);

  // Subsequent ready hooks do not notify again.
  runHook("ready");
  assert.equal(notifications.length, 1);
});

test("Actors directory button includes a descriptive hover tooltip for GMs", () => {
  (globalThis as any).game.user.isGM = true;
  const root = new FakeElement();
  runHook("renderActorDirectory", {}, root);
  assert.equal(root.children.length, 1);
  assert.match(root.children[0].innerHTML, /Import Demiplane PDF/);
  assert.match(root.children[0].title, /Demiplane Daggerheart character sheet PDF/i);
});
