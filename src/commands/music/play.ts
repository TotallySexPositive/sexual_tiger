import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type {
    ButtonInteraction,
    ChatInputCommandInteraction,
    GuildMember,
    ModalSubmitInteraction,
    StringSelectMenuInteraction,
} from 'discord.js';
import * as DAL from "../../dal";
import * as UTIL from "../../utils";
import {
    dismissExpiredTable,
    formatSongDetails,
    getFallbackKey,
    getOrCreateTableStore,
    handlePageJumpModal,
    handlePaginationButton,
    parseRowPlayButton,
    renderPaginatedTable,
} from "../../table_ui";
import type { PaginatedInteraction } from "../../table_ui";
import type { CustomNodeJsGlobal } from "../../types/CustomNodeJsGlobal";

declare const global: CustomNodeJsGlobal;

const PREFIX = 'play';

interface MatchSong {
    song_id: number;
    name: string;
    duration?: number;
    num_plays?: number;
    [key: string]: any;
}

interface PlayMatchMeta {
    query: string;
    songs: MatchSong[];
}

const playStore = getOrCreateTableStore<string, PlayMatchMeta>(PREFIX);

async function renderPlayMatches(
    interaction: PaginatedInteraction,
    query: string,
    songs: MatchSong[],
    page: number
): Promise<void> {
    await renderPaginatedTable<MatchSong, string, PlayMatchMeta>({
        interaction,
        store: playStore,
        prefix: PREFIX,
        items: songs,
        page,
        getRowLabel: song => song.name ?? "Unknown",
        getRowValue: song => String(song.song_id),
        getRowDetails: formatSongDetails,
        hideControlsOnSinglePage: true,
        stateExtras: {
            searchTerm: query,
            meta: { query, songs },
        },
    });
}

export const data = new SlashCommandBuilder()
    .setName('play')
    .setDescription("Play a song by name or ID.")
    .addStringOption(opt => opt
        .setName('song')
        .setDescription('Song name or ID to play')
        .setRequired(true));

export async function playSongByIdentifier(
    interaction: ChatInputCommandInteraction | StringSelectMenuInteraction | ButtonInteraction,
    song_identifier: string
) {
    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        return interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
    }

    const vc = (interaction.member as GuildMember | null)?.voice?.channel;
    if (!vc) {
        return interaction.reply({ content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.", flags: MessageFlags.Ephemeral });
    }

    let found_song: MatchSong | undefined;
    const { err, song } = DAL.findSongByIdentifier(song_identifier) as { err?: Error; song?: MatchSong };

    if (err) {
        return interaction.reply({ content: "An error occured while searching for song.", flags: MessageFlags.Ephemeral });
    } else if (song === undefined) {
        const { err: err_s, songs } = (DAL.searchForSongs as any)(song_identifier, null) as { err?: Error; songs?: MatchSong[] };
        if (err_s) {
            return interaction.reply({ content: "We crashed while searching for similar songs.", flags: MessageFlags.Ephemeral });
        } else if (!songs || songs.length === 0) {
            return interaction.reply({ content: "There is no song by that name/id, and couldnt find any close matches.", flags: MessageFlags.Ephemeral });
        } else if (songs.length === 1) {
            found_song = songs[0];
        } else {
            await renderPlayMatches(interaction as PaginatedInteraction, song_identifier, songs, 1);
            return;
        }
    } else {
        found_song = song;
    }

    server.song_queue = [found_song as any];
    if (interaction.isMessageComponent()) {
        await interaction.deferUpdate();
    } else {
        await Promise.all([
            interaction.reply({
                content: 'Done.',
                flags: MessageFlags.Ephemeral,
            }),
            playStore.dismissForOwner(getFallbackKey(interaction)),
        ]);
    }
    UTIL.playAudio(interaction, vc, server);
}

export async function execute(interaction: ChatInputCommandInteraction) {
    const song_identifier = interaction.options.getString('song', true);
    return playSongByIdentifier(interaction, song_identifier);
}

export async function handlePlayButton(interaction: ButtonInteraction) {
    const state = playStore.getState(interaction);
    if (!state || !state.meta) {
        await dismissExpiredTable(interaction);
        return;
    }

    const rowPlay = parseRowPlayButton(interaction, PREFIX);
    if (rowPlay) {
        await playSongByIdentifier(interaction, rowPlay.value);
        return;
    }

    const pageResult = await handlePaginationButton(interaction, PREFIX, state);
    if (pageResult.handled && pageResult.page !== undefined) {
        await renderPlayMatches(interaction, state.meta.query, state.meta.songs, pageResult.page);
    }
}

export async function handlePlayModal(interaction: ModalSubmitInteraction) {
    const state = playStore.getState(interaction);
    if (!state || !state.meta) {
        await dismissExpiredTable(interaction);
        return;
    }

    const modalResult = await handlePageJumpModal(interaction, PREFIX, state);
    if (modalResult.handled && modalResult.page !== undefined) {
        await renderPlayMatches(interaction, state.meta.query, state.meta.songs, modalResult.page);
    }
}
