import { SlashCommandBuilder, ButtonBuilder, ButtonStyle, ActionRowBuilder, MessageFlags } from 'discord.js';
import type {
    ChatInputCommandInteraction,
    ButtonInteraction,
    ModalSubmitInteraction,
    GuildMember,
} from 'discord.js';
import { AudioPlayerStatus } from '@discordjs/voice';
import * as DAL from "../../dal";
import * as UTIL from "../../utils";
import {
    buildButtonRow,
    buildTableContent,
    dismissExpiredTable,
    formatSongDetails,
    getOrCreateTableStore,
    handlePageJumpModal,
    handlePaginationButton,
    parseRowPlayButton,
    renderPaginatedTable,
    truncateText,
} from "../../table_ui";
import type { PaginatedInteraction } from "../../table_ui";
import type { CustomNodeJsGlobal } from "../../types/CustomNodeJsGlobal";
import type { Server } from "../../types/Server";
import { playSongByIdentifier } from "./play";
import { shuffleQueue } from "./shuffle";

declare const global: CustomNodeJsGlobal;

const PREFIX = 'queue';

interface QueueSong {
    song_id: number;
    name: string;
    duration?: number;
    num_plays?: number;
    [key: string]: any;
}

const TABLE_OPTIONS = {
    skinny: true,
    intersectionCharacter: "+",
    columns: [
        { field: "pos", name: "#" },
        { field: "song_id", name: "ID" },
        { field: "name", name: "Name" },
    ],
};

const queueStore = getOrCreateTableStore(PREFIX);

function buildControlRow(server: Server): ActionRowBuilder<ButtonBuilder> {
    const isPlaying = server?.audioPlayer?.state?.status === AudioPlayerStatus.Playing;

    return buildButtonRow([
        {
            customId: `${PREFIX}_playpause`,
            label: isPlaying ? '⏸ Pause' : '▶ Play',
            style: isPlaying ? ButtonStyle.Primary : ButtonStyle.Success,
        },
        {
            customId: `${PREFIX}_skip`,
            label: '⏭ Skip',
            style: ButtonStyle.Danger,
        },
        {
            customId: `${PREFIX}_shuffle`,
            label: '🔀 Shuffle',
            style: ButtonStyle.Primary,
        },
        {
            customId: `${PREFIX}_clear`,
            label: '🗑 Clear',
            style: ButtonStyle.Danger,
        },
    ]);
}

async function renderQueue(
    interaction: PaginatedInteraction,
    server: Server,
    page: number = 1
): Promise<void> {
    await renderPaginatedTable({
        interaction,
        store: queueStore,
        prefix: PREFIX,
        items: server.song_queue as unknown as QueueSong[],
        page,
        getRowLabel: (song, idx) => `${idx + 1}. ${song.name ?? "Unknown"}`,
        getRowValue: song => String(song.song_id),
        getRowDetails: formatSongDetails,
        buildExtraRows: () => [buildControlRow(server)],
        emptyContent: "There are no songs in the queue.",
        emptyUpdateContent: "The queue is now empty.",
    });
}

export const data = new SlashCommandBuilder()
    .setName('queue')
    .setDescription("Queue a song by name or ID, or view the queue.")
    .addStringOption(opt => opt
        .setName('song')
        .setDescription('Song name or ID to queue. Omit to view queue.')
        .setRequired(false));

export async function execute(interaction: ChatInputCommandInteraction) {
    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        return interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
    }

    const vc = (interaction.member as GuildMember | null)?.voice?.channel;
    if (!vc) {
        return interaction.reply({ content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.", flags: MessageFlags.Ephemeral });
    }

    const song_identifier = interaction.options.getString('song');

    // ── View queue ───────────────────────────────────────────────────────────
    if (!song_identifier) {
        await renderQueue(interaction, server, 1);
        return;
    }

    // ── Queue a song ─────────────────────────────────────────────────────────
    let found_song: QueueSong;
    const { err, song } = DAL.findSongByIdentifier(song_identifier) as { err?: Error; song?: QueueSong };

    if (err) {
        return interaction.reply({ content: "An error occured while searching for song.", flags: MessageFlags.Ephemeral });
    } else if (song === undefined) {
        const { err: err_s, songs } = DAL.searchForSongs(song_identifier, 15) as { err?: Error; songs?: QueueSong[] };
        if (err_s) {
            return interaction.reply({ content: "We crashed while searching for similar songs.", flags: MessageFlags.Ephemeral });
        } else if (!songs || songs.length === 0) {
            return interaction.reply({ content: "There is no song by that name/id, and couldnt find any close matches.", flags: MessageFlags.Ephemeral });
        } else if (songs.length === 1) {
            found_song = songs[0];
        } else {
            const { content } = buildTableContent(
                songs,
                1,
                TABLE_OPTIONS,
                (s, i) => ({ pos: String(i + 1), song_id: String(s.song_id), name: truncateText(s.name ?? "") }),
                15
            );
            return interaction.reply({ content: `That song didn't exist. Close matches:\n${content}`, flags: MessageFlags.Ephemeral });
        }
    } else {
        found_song = song;
    }

    server.song_queue.push(found_song as any);
    const position = server.song_queue.length;
    const ahead = position - 1;
    const aheadStr = ahead === 0 ? "It's up next!" : `${ahead} song${ahead === 1 ? '' : 's'} ahead of it.`;
    await interaction.reply({ content: `Queued: **${found_song.name}** (position ${position}) — ${aheadStr}`, flags: MessageFlags.Ephemeral });
}

export async function handleQueueButton(interaction: ButtonInteraction) {
    const state = queueStore.getState(interaction);
    if (!state) {
        await dismissExpiredTable(interaction);
        return;
    }

    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        return interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
    }

    const rowPlay = parseRowPlayButton(interaction, PREFIX);
    if (rowPlay) {
        const vc = (interaction.member as GuildMember | null)?.voice?.channel;
        if (!vc) {
            return interaction.reply({
                content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (rowPlay.index < server.song_queue.length) {
            server.song_queue = server.song_queue.slice(rowPlay.index);
            await interaction.deferUpdate();
            UTIL.playAudio(interaction, vc, server);
        } else {
            await playSongByIdentifier(interaction, rowPlay.value);
        }
        return;
    }

    const customId = interaction.customId;

    // ── Play/Pause ───────────────────────────────────────────────────────────
    if (customId === `${PREFIX}_playpause`) {
        if (!server.audioPlayer) {
            return interaction.reply({ content: "Nothing is playing.", flags: MessageFlags.Ephemeral });
        }
        if (server.audioPlayer.state.status === AudioPlayerStatus.Playing) {
            server.audioPlayer.pause();
        } else {
            server.audioPlayer.unpause();
        }
        return renderQueue(interaction, server, state.page);
    }

    // ── Skip ─────────────────────────────────────────────────────────────────
    if (customId === `${PREFIX}_skip`) {
        if (!server.audioPlayer) {
            return interaction.reply({ content: "Nothing is playing.", flags: MessageFlags.Ephemeral });
        }
        server.audioPlayer.stop(true);
        return renderQueue(interaction, server, state.page);
    }

    // ── Shuffle ──────────────────────────────────────────────────────────────
    if (customId === `${PREFIX}_shuffle`) {
        shuffleQueue(server);
        return renderQueue(interaction, server, 1);
    }

    // ── Clear ────────────────────────────────────────────────────────────────
    if (customId === `${PREFIX}_clear`) {
        server.song_queue.length = 0;
        return renderQueue(interaction, server, state.page);
    }

    // ── Pagination ───────────────────────────────────────────────────────────
    const pageResult = await handlePaginationButton(interaction, PREFIX, state);
    if (pageResult.handled) {
        if (pageResult.page !== undefined) {
            await renderQueue(interaction, server, pageResult.page);
        }
        return;
    }
}

export async function handleQueueModal(interaction: ModalSubmitInteraction) {
    const state = queueStore.getState(interaction);
    if (!state) {
        await dismissExpiredTable(interaction);
        return;
    }

    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        return interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
    }

    const modalResult = await handlePageJumpModal(interaction, PREFIX, state);
    if (modalResult.handled && modalResult.page !== undefined) {
        await renderQueue(interaction, server, modalResult.page);
    }
}
