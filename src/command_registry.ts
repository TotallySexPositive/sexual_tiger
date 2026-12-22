import fs from 'node:fs';
import path from 'node:path';
import {
    Collection,
    Routes,
    type ChatInputCommandInteraction,
    type Client,
    type MessageContextMenuCommandInteraction,
} from 'discord.js';
import * as DAL from './dal';
import {
    getDynamicTagCommands,
    MAX_GUILD_SLASH_COMMANDS,
} from './commands/fun/tag_commands';

export interface SlashCommandModule {
    data: { name: string; description?: string; toJSON(): unknown };
    execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
}

export interface MessageContextCommandModule {
    data: { name: string; toJSON(): unknown };
    execute: (interaction: MessageContextMenuCommandInteraction) => Promise<void>;
}

export interface DynamicCommandRefreshResult {
    added: string[];
    removed: string[];
    activeCount: number;
    maxDynamicSlots: number;
    overflowTags: string[];
}

export interface CommandSlotSummary {
    staticSlashCount: number;
    dynamicTagCount: number;
    totalSlashCount: number;
    maxSlashCommands: number;
    remainingSlots: number;
    overflowTags: string[];
}

export interface GuildSyncResult extends DynamicCommandRefreshResult {
    syncedGuilds: number;
    error?: Error;
}

export interface DynamicTagCommandSummary {
    name: string;
    description: string;
    imageCount: number;
}

const COMMAND_CATEGORIES = ['admin', 'fun', 'misc', 'music'] as const;

interface RegistryState {
    staticSlashCommands: Collection<string, SlashCommandModule>;
    staticSlashByCategory: Map<string, SlashCommandModule[]>;
    messageContextCommands: Collection<string, MessageContextCommandModule>;
    dynamicTagCommands: Collection<string, SlashCommandModule>;
    dynamicTagSummaries: DynamicTagCommandSummary[];
    overflowTagNames: string[];
    syncChain: Promise<void>;
}

function getRegistryState(): RegistryState {
    const g = globalThis as { __commandRegistryState?: RegistryState };
    if (!g.__commandRegistryState) {
        g.__commandRegistryState = {
            staticSlashCommands: new Collection<string, SlashCommandModule>(),
            staticSlashByCategory: new Map<string, SlashCommandModule[]>(),
            messageContextCommands: new Collection<string, MessageContextCommandModule>(),
            dynamicTagCommands: new Collection<string, SlashCommandModule>(),
            dynamicTagSummaries: [],
            overflowTagNames: [],
            syncChain: Promise.resolve(),
        };
    }
    return g.__commandRegistryState;
}

function loadCommandsFromDir(
    dirPath: string,
    state: RegistryState,
    categoryList: SlashCommandModule[]
): void {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });

    for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);

        if (entry.isDirectory()) {
            loadCommandsFromDir(fullPath, state, categoryList);
        } else if (entry.name.endsWith('.js') || entry.name.endsWith('.ts')) {
            try {
                delete require.cache[require.resolve(fullPath)];
                const mod = require(fullPath) as {
                    data?: SlashCommandModule['data'];
                    execute?: SlashCommandModule['execute'];
                    contextCommands?: MessageContextCommandModule[];
                };

                if (mod.data && typeof mod.execute === 'function') {
                    const cmd: SlashCommandModule = {
                        data: mod.data,
                        execute: mod.execute,
                    };
                    state.staticSlashCommands.set(cmd.data.name, cmd);
                    categoryList.push(cmd);
                }

                if (Array.isArray(mod.contextCommands)) {
                    for (const ctx of mod.contextCommands) {
                        if (ctx?.data && typeof ctx.execute === 'function') {
                            state.messageContextCommands.set(ctx.data.name, ctx);
                        }
                    }
                }
            } catch (err) {
                console.error(`Failed to load command ${fullPath}:`, (err as Error).message);
            }
        }
    }
}

export function loadAllCommands(): void {
    const state = getRegistryState();
    state.staticSlashCommands.clear();
    state.staticSlashByCategory.clear();
    state.messageContextCommands.clear();

    for (const category of COMMAND_CATEGORIES) {
        const categoryPath = path.resolve(__dirname, 'commands', category);
        const categoryList: SlashCommandModule[] = [];
        state.staticSlashByCategory.set(category, categoryList);

        if (!fs.existsSync(categoryPath)) continue;
        loadCommandsFromDir(categoryPath, state, categoryList);
        categoryList.sort((a, b) => a.data.name.localeCompare(b.data.name));
    }

    refreshDynamicTagCommands();
}

export function refreshDynamicTagCommands(): DynamicCommandRefreshResult {
    const state = getRegistryState();
    const prevNames = new Set(state.dynamicTagCommands.keys());

    const reservedNames = new Set(state.staticSlashCommands.keys());
    const maxDynamicSlots = Math.max(0, MAX_GUILD_SLASH_COMMANDS - state.staticSlashCommands.size);

    const { commands, overflowTags } = getDynamicTagCommands(reservedNames, maxDynamicSlots);

    state.dynamicTagCommands.clear();
    state.dynamicTagSummaries = [];

    for (const entry of commands) {
        state.dynamicTagCommands.set(entry.data.name, {
            data: entry.data,
            execute: entry.execute,
        });
        state.dynamicTagSummaries.push({
            name: entry.data.name,
            description: entry.data.description,
            imageCount: entry.tag.image_count,
        });
    }

    state.overflowTagNames = overflowTags;

    const nextNames = new Set(state.dynamicTagCommands.keys());
    const added = [...nextNames].filter((name) => !prevNames.has(name)).sort();
    const removed = [...prevNames].filter((name) => !nextNames.has(name)).sort();

    return {
        added,
        removed,
        activeCount: state.dynamicTagCommands.size,
        maxDynamicSlots,
        overflowTags: [...overflowTags],
    };
}

export function getSlashCommand(name: string): SlashCommandModule | undefined {
    const state = getRegistryState();
    return state.staticSlashCommands.get(name) ?? state.dynamicTagCommands.get(name);
}

export function getMessageContextCommand(name: string): MessageContextCommandModule | undefined {
    const state = getRegistryState();
    return state.messageContextCommands.get(name);
}

export function getStaticCommandNames(): Set<string> {
    return new Set(getRegistryState().staticSlashCommands.keys());
}

export function getCommandSlotSummary(): CommandSlotSummary {
    const state = getRegistryState();
    const staticSlashCount = state.staticSlashCommands.size;
    const dynamicTagCount = state.dynamicTagCommands.size;
    const totalSlashCount = staticSlashCount + dynamicTagCount;
    return {
        staticSlashCount,
        dynamicTagCount,
        totalSlashCount,
        maxSlashCommands: MAX_GUILD_SLASH_COMMANDS,
        remainingSlots: Math.max(0, MAX_GUILD_SLASH_COMMANDS - totalSlashCount),
        overflowTags: [...state.overflowTagNames],
    };
}

export function getCommandsByCategory(category: string): SlashCommandModule[] {
    return [...(getRegistryState().staticSlashByCategory.get(category) ?? [])];
}

export function getDynamicTagCommandSummaries(): DynamicTagCommandSummary[] {
    return [...getRegistryState().dynamicTagSummaries];
}

export function getAllCommandRecords(): DAL.CommandRecord[] {
    const state = getRegistryState();
    const records: DAL.CommandRecord[] = [];
    for (const name of state.staticSlashCommands.keys()) {
        records.push({ command: name, default_access: 1 });
    }
    for (const name of state.dynamicTagCommands.keys()) {
        records.push({ command: name, default_access: 1 });
    }
    return records;
}

export function buildRegistrationPayload(): unknown[] {
    const state = getRegistryState();
    return [
        ...state.staticSlashCommands.values(),
        ...state.dynamicTagCommands.values(),
        ...state.messageContextCommands.values(),
    ].map((cmd) => cmd.data.toJSON());
}

export interface SyncGuildOptions {
    guildId?: string;
    clearGlobal?: boolean;
}

export async function syncGuildCommands(
    client: Client,
    guildIdOrOptions?: string | SyncGuildOptions
): Promise<GuildSyncResult> {
    const options: SyncGuildOptions =
        typeof guildIdOrOptions === 'string'
            ? { guildId: guildIdOrOptions }
            : (guildIdOrOptions ?? {});

    const state = getRegistryState();

    let result: GuildSyncResult = {
        added: [],
        removed: [],
        activeCount: state.dynamicTagCommands.size,
        maxDynamicSlots: Math.max(0, MAX_GUILD_SLASH_COMMANDS - state.staticSlashCommands.size),
        overflowTags: [...state.overflowTagNames],
        syncedGuilds: 0,
    };

    const runSync = async (): Promise<void> => {
        const refreshed = refreshDynamicTagCommands();
        result = { ...refreshed, syncedGuilds: 0 };

        DAL.insertCommands(getAllCommandRecords());

        if (!client.user) {
            return;
        }

        const body = buildRegistrationPayload();

        try {
            if (options.clearGlobal) {
                await client.rest.put(Routes.applicationCommands(client.user.id), { body: [] });
            }

            const targetGuildIds = options.guildId
                ? [options.guildId]
                : [...client.guilds.cache.keys()];

            for (const gid of targetGuildIds) {
                try {
                    await client.rest.put(
                        Routes.applicationGuildCommands(client.user.id, gid),
                        { body }
                    );
                    result.syncedGuilds += 1;
                } catch (err) {
                    console.error(`Failed to register commands in guild ${gid}:`, err);
                    result.error = err instanceof Error ? err : new Error(String(err));
                }
            }
        } catch (err) {
            console.error('Failed during guild command sync:', err);
            result.error = err instanceof Error ? err : new Error(String(err));
        }
    };

    const next = state.syncChain.then(runSync, runSync);
    state.syncChain = next.then(
        () => undefined,
        () => undefined
    );
    await next;

    return result;
}
