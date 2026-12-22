import {
    ChatInputCommandInteraction,
    SlashCommandBuilder,
} from 'discord.js';
import * as DAL from '../../dal';
import * as UTIL from '../../utils';

export const MAX_GUILD_SLASH_COMMANDS = 100;
export const DISCORD_COMMAND_NAME_REGEX = /^[a-z0-9_-]{1,32}$/;

export const DEFAULT_TAG_DESCRIPTIONS: Record<string, string> = {
    peter: 'Post an image to trigger Peter.',
};

export interface DynamicTagCommand {
    data: SlashCommandBuilder;
    execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
    tag: DAL.TagWithCount;
}

export type TagNameValidationResult =
    | { ok: true; name: string }
    | { ok: false; error: string };

export function normalizeTagName(raw: string): string {
    return raw.trim().toLowerCase();
}

export function validateTagName(
    raw: string,
    reservedNames?: ReadonlySet<string>
): TagNameValidationResult {
    const name = normalizeTagName(raw);

    if (!name) {
        return { ok: false, error: 'Tag name cannot be blank.' };
    }

    if (DAL.isInt(name)) {
        return { ok: false, error: 'Tag names cannot be integers.' };
    }

    if (name.includes(' ')) {
        return { ok: false, error: 'Tag names must be a single word (no spaces).' };
    }

    if (name.length > 32) {
        return { ok: false, error: 'Tag names must be 32 characters or fewer.' };
    }

    if (!DISCORD_COMMAND_NAME_REGEX.test(name)) {
        return {
            ok: false,
            error: 'Tag names may only contain lowercase letters, numbers, `_`, and `-`.',
        };
    }

    if (reservedNames && reservedNames.has(name)) {
        return {
            ok: false,
            error: `\`/${name}\` is already used by a built-in command.`,
        };
    }

    return { ok: true, name };
}

export function formatTagDescription(tag: Pick<DAL.Tag, 'name' | 'description'>): string {
    const custom = tag.description?.trim();
    const raw =
        custom && custom.length > 0
            ? custom
            : DEFAULT_TAG_DESCRIPTIONS[tag.name.toLowerCase()] ?? `Post an image of ${tag.name}.`;
    return raw.length > 100 ? `${raw.slice(0, 97)}...` : raw;
}

export function buildTagSlashCommand(
    tag: Pick<DAL.Tag, 'name' | 'description'>
): {
    data: SlashCommandBuilder;
    execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
} {
    const cmdName = tag.name.toLowerCase();
    const data = new SlashCommandBuilder()
        .setName(cmdName)
        .setDescription(formatTagDescription(tag));

    const execute = async (interaction: ChatInputCommandInteraction): Promise<void> => {
        await interaction.deferReply();
        await UTIL.postRandomImageByTag(interaction, tag.name);
    };

    return { data, execute };
}

export function getDynamicTagCommands(
    reservedNames: ReadonlySet<string>,
    maxSlots: number
): { commands: DynamicTagCommand[]; overflowTags: string[] } {
    const { err, tags } = DAL.getPopulatedTags();
    if (err || !tags) {
        console.error('Failed to load populated tags for dynamic commands:', err);
        return { commands: [], overflowTags: [] };
    }

    const eligible: DAL.TagWithCount[] = [];
    for (const tag of tags) {
        const check = validateTagName(tag.name, reservedNames);
        if (!check.ok) {
            console.warn(`Skipping tag "${tag.name}" for slash command registration: ${check.error}`);
            continue;
        }
        eligible.push(tag);
    }

    const limit = Math.max(0, maxSlots);
    const active = eligible.slice(0, limit);
    const overflowTags = eligible.slice(limit).map((t) => t.name);

    const commands: DynamicTagCommand[] = active.map((tag) => {
        const built = buildTagSlashCommand(tag);
        return {
            data: built.data,
            execute: built.execute,
            tag,
        };
    });

    return { commands, overflowTags };
}
