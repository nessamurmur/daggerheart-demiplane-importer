import type { ImportRuntime } from "../src/importer.ts";
import { setPath } from "../src/core.ts";
import type { DocumentSource } from "../src/types.ts";

export interface WorldEvent { op: "createActor" | "createEmbedded" | "update" | "delete"; id: string; type?: string; detail?: string; }

/** The creation label executePlan's order is about: main class, then multiclass, then the item's own type. */
export function itemLabel(source: DocumentSource): string {
  if (source.type === "class") return source.system?.isMulticlass ? "class:multi" : "class:main";
  return String(source.type ?? "");
}

export interface FakeActor {
  id: string; uuid: string; name: string; type: string; deleted: boolean;
  system: { updateArmorValue: (data: { value?: number }) => Promise<void> } & Record<string, unknown>;
  flags: Record<string, unknown>; items: unknown[];
  createEmbeddedDocuments(type: string, data: DocumentSource[]): Promise<{ id?: string; _stats?: { compendiumSource?: string | null; duplicateSource?: string | null } }[]>;
  update(data: Record<string, unknown>): Promise<FakeActor | undefined>;
  delete(): Promise<FakeActor | undefined>;
}

/** Plain data view of a FakeActor (without methods), safe for structuredClone and assert.deepEqual. */
export function actorSnapshot(actor: FakeActor) {
  const { updateArmorValue: _, ...system } = actor.system;
  return structuredClone({
    id: actor.id,
    uuid: actor.uuid,
    name: actor.name,
    type: actor.type,
    deleted: actor.deleted,
    flags: actor.flags,
    items: actor.items,
    system,
  });
}

/**
 * Records every write executePlan performs. `failAt` declines the Nth write (0-based) on newly created
 * documents the way Foundry does: create returns nothing, update and delete return undefined.
 * An existing bystander actor (sharing the imported character's default name) lives in the world's
 * actor collection and is resolvable via `runtime.getDocument`, `fromUuid`, and `game.actors`.
 */
export function world(options: { failAt?: number | null; isGM?: boolean; bystanderName?: string } = {}) {
  const events: WorldEvent[] = [];
  const created: FakeActor[] = [];
  let writes = 0;
  const declined = () => { const index = writes++; return options.failAt != null && index === options.failAt; };

  const makeActor = (source: DocumentSource, existing = false): FakeActor => {
    const actor: FakeActor = {
      id: String(source._id), uuid: `Actor.${source._id}`, name: String(source.name ?? source._id), type: String(source.type ?? "character"),
      deleted: false, flags: {}, items: [],
      system: {
        armorScore: { value: 0, max: 0 },
        resources: { hitPoints: { value: 0 }, stress: { value: 0 }, hope: { value: 0 } },
        ...structuredClone(source.system ?? {}),
        updateArmorValue: async (data: { value?: number }) => {
          if (!existing && declined()) return;
          if (typeof data?.value === "number") (actor.system.armorScore as { value: number }).value = data.value;
          events.push({ op: "update", id: actor.id });
        },
      },
      createEmbeddedDocuments: async (type, data) => {
        if (!existing && declined()) return [];
        events.push({ op: "createEmbedded", id: actor.id, type, detail: data.map(item => itemLabel(item)).join(",") });
        const docs: { id?: string; _stats: { compendiumSource: string | null; duplicateSource: string | null } }[] = data.map(item => ({
          ...structuredClone(item), id: String(item._id), _stats: { compendiumSource: null, duplicateSource: null, ...(item._stats as object) },
        }));
        for (const item of data) for (const link of item.system?.features ?? []) {
          const uuid = typeof link === "string" ? link : link?.item;
          if (typeof uuid === "string") docs.push({ id: `granted-${uuid}`, _stats: { compendiumSource: uuid.startsWith("Compendium.") ? uuid : null, duplicateSource: uuid.startsWith("Compendium.") ? null : uuid } });
        }
        if (type === "Item") actor.items.push(...docs);
        return docs;
      },
      update: async data => {
        if (!existing && declined()) return undefined;
        for (const [path, value] of Object.entries(data)) setPath(actor, path, value);
        events.push({ op: "update", id: actor.id });
        return actor;
      },
      delete: async () => {
        if (!existing && declined()) return undefined;
        actor.deleted = true;
        events.push({ op: "delete", id: actor.id });
        return actor;
      },
    };
    return actor;
  };

  const bystander = makeActor({ _id: "existing-hero", name: options.bystanderName ?? "Fixture", type: "character" }, true);
  const actors = new Map<string, FakeActor>([[bystander.id, bystander]]);
  const actorsByUuid = new Map<string, FakeActor>([[bystander.uuid, bystander]]);
  const actorList = () => [...actors.values()];
  const game = {
    actors: {
      get contents() { return actorList(); },
      get size() { return actors.size; },
      get: (id: string) => actors.get(id),
      has: (id: string) => actors.has(id),
      getName: (name: string) => actorList().find(actor => actor.name === name),
      find: (predicate: (actor: FakeActor) => unknown) => actorList().find(predicate),
      filter: (predicate: (actor: FakeActor) => unknown) => actorList().filter(predicate),
      forEach: (callback: (actor: FakeActor) => void) => actorList().forEach(callback),
      [Symbol.iterator]: () => actors.values(),
    },
  };

  const runtime: ImportRuntime = {
    version: "2.10.2", moduleVersion: "0.1.2", domains: ["sage"], isGM: options.isGM ?? true, levelupAuto: true, maxLoadout: 5,
    id: () => "generated-id",
    getDocument: async uuid => actorsByUuid.get(uuid) ?? { name: uuid, uuid },
    preview: source => source,
    createActor: async source => {
      if (declined()) return undefined;
      const actor = makeActor(source);
      created.push(actor);
      actors.set(actor.id, actor);
      actorsByUuid.set(actor.uuid, actor);
      events.push({ op: "createActor", id: actor.id, type: actor.type });
      return actor;
    },
    localize: key => key,
  };
  return { runtime, events, created, bystander, actors, game };
}

/** Runs `fn` with the fake world's `game.actors` and `fromUuid` bound to globals, restoring them afterwards. */
export async function withWorld<T>(
  options: { failAt?: number | null; isGM?: boolean; bystanderName?: string },
  fn: (env: ReturnType<typeof world>) => Promise<T>,
): Promise<T> {
  const env = world(options);
  const globals = globalThis as Record<string, unknown>;
  const hadGame = Object.hasOwn(globals, "game");
  const prevGame = globals.game;
  const hadFromUuid = Object.hasOwn(globals, "fromUuid");
  const prevFromUuid = globals.fromUuid;
  globals.game = env.game;
  globals.fromUuid = env.runtime.getDocument;
  try {
    return await fn(env);
  } finally {
    if (hadGame) globals.game = prevGame;
    else delete globals.game;
    if (hadFromUuid) globals.fromUuid = prevFromUuid;
    else delete globals.fromUuid;
  }
}
