import { SlashCommandBuilder, ButtonBuilder, ButtonStyle, ActionRowBuilder, MessageFlags } from 'discord.js';
import { AudioPlayerStatus } from '@discordjs/voice';
import * as DAL from "../../dal";
import {
    buildTableContent,
    buildPaginationRow,
    buildPageJumpModal,
    sendOrUpdatePaginatedMessage,
    getState,
    DEFAULT_PAGE_SIZE,
} from "../../table_ui";
const asciitable = require('asciitable');

const PREFIX = 'queue';

const TABLE_OPTIONS = {
    skinny: true,
    intersectionCharacter: "+",
    columns: [
        { field: "pos",     name: "#" },
        { field: "song_id", name: "ID" },
        { field: "name",    name: "Name" },
    ],
};

/** @type {Map<string, import('../../table_ui').TableState<string>>} */
const stateStore = new Map();

function buildControlRow(server) {
    const isPlaying = server?.audioPlayer?.state?.status === AudioPlayerStatus.Playing;

    const playPauseBtn = new ButtonBuilder()
        .setCustomId(`${PREFIX}_playpause`)
        .setLabel(isPlaying ? '⏸ Pause' : '▶ Play')
        .setStyle(isPlaying ? ButtonStyle.Primary : ButtonStyle.Success);

    const skipBtn = new ButtonBuilder()
        .setCustomId(`${PREFIX}_skip`)
        .setLabel('⏭ Skip')
        .setStyle(ButtonStyle.Danger);

    return new ActionRowBuilder().addComponents(playPauseBtn, skipBtn);
}

function buildQueueMessage(server, page) {
    const queue = server.song_queue;
    if (queue.length === 0) return null;

    const totalPages = Math.max(1, Math.ceil(queue.length / DEFAULT_PAGE_SIZE));
    const actualPage = Math.min(Math.max(1, page), totalPages);
    const startIdx   = (actualPage - 1) * DEFAULT_PAGE_SIZE;
    const displayed  = queue.slice(startIdx, startIdx + DEFAULT_PAGE_SIZE);

    const pageRows = displayed.map((song, idx) => ({
        pos:     String(startIdx + idx + 1),
        song_id: String(song.song_id),
        name:    song.name,
    }));

    const table = asciitable(TABLE_OPTIONS, pageRows);
    return { content: "```" + table + "```", page: actualPage, totalPages };
}

export const data = new SlashCommandBuilder()
    .setName('queue')
    .setDescription("Queue a song by name or ID, or view the queue.")
    .addStringOption(opt => opt
        .setName('song')
        .setDescription('Song name or ID to queue. Omit to view queue.')
        .setRequired(false));

export async function execute(interaction) {
    const server = global.servers.get(interaction.guildId);
    const vc = interaction.member.voice.channel;

    if (!vc) {
        return interaction.reply({ content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.", flags: MessageFlags.Ephemeral });
    }

    const song_identifier = interaction.options.getString('song');

    // ── View queue ───────────────────────────────────────────────────────────
    if (!song_identifier) {
        if (!server.song_queue.length) {
            return interaction.reply({ content: "There are no songs in the queue.", flags: MessageFlags.Ephemeral });
        }

        const result        = buildQueueMessage(server, 1);
        const state         = { searchTerm: null, page: result.page, totalPages: result.totalPages, sortField: null, sortDirection: null };
        const paginationRow = buildPaginationRow(PREFIX, result.page, result.totalPages);
        const controlRow    = buildControlRow(server);

        await sendOrUpdatePaginatedMessage(interaction, stateStore, state, result.content, [paginationRow, controlRow]);
        return;
    }

    // ── Queue a song ─────────────────────────────────────────────────────────
    let found_song;
    let { err, song } = DAL.findSongByIdentifier(song_identifier);

    if (err) {
        return interaction.reply({ content: "An error occured while searching for song.", flags: MessageFlags.Ephemeral });
    } else if (song === undefined) {
        let { err: err_s, songs } = DAL.searchForSongs(song_identifier, 15);
        if (err_s) {
            return interaction.reply({ content: "We crashed while searching for similar songs.", flags: MessageFlags.Ephemeral });
        } else if (!songs || songs.length === 0) {
            return interaction.reply({ content: "There is no song by that name/id, and couldnt find any close matches.", flags: MessageFlags.Ephemeral });
        } else if (songs.length === 1) {
            found_song = songs[0];
        } else {
            const rows  = songs.map((s, i) => ({ pos: String(i + 1), song_id: String(s.song_id), name: s.name }));
            const table = asciitable(TABLE_OPTIONS, rows);
            return interaction.reply({ content: `That song didn't exist. Close matches:\n\`\`\`${table}\`\`\``, flags: MessageFlags.Ephemeral });
        }
    } else {
        found_song = song;
    }

    server.song_queue.push(found_song);
    const position = server.song_queue.length;
    const ahead    = position - 1;
    const aheadStr = ahead === 0 ? "It's up next!" : `${ahead} song${ahead === 1 ? '' : 's'} ahead of it.`;
    await interaction.reply({ content: `Queued: **${found_song.name}** (position ${position}) — ${aheadStr}`, flags: MessageFlags.Ephemeral });
}

export async function handleQueueButton(interaction) {
    const server   = global.servers.get(interaction.guildId);
    const customId = interaction.customId;

    // ── Play/Pause ───────────────────────────────────────────────────────────
    if (customId === `${PREFIX}_playpause`) {
        if (!server?.audioPlayer) {
            return interaction.reply({ content: "Nothing is playing.", flags: MessageFlags.Ephemeral });
        }
        if (server.audioPlayer.state.status === AudioPlayerStatus.Playing) {
            server.audioPlayer.pause();
        } else {
            server.audioPlayer.unpause();
        }
        return refreshQueueMessage(interaction, server);
    }

    // ── Skip ─────────────────────────────────────────────────────────────────
    if (customId === `${PREFIX}_skip`) {
        if (!server?.audioPlayer) {
            return interaction.reply({ content: "Nothing is playing.", flags: MessageFlags.Ephemeral });
        }
        server.audioPlayer.stop();
        return refreshQueueMessage(interaction, server);
    }

    // ── Pagination ───────────────────────────────────────────────────────────
    const state = getState(stateStore, interaction);
    if (!state) {
        return interaction.reply({ content: "Session expired. Run /queue again.", flags: MessageFlags.Ephemeral });
    }

    let { page, totalPages } = state;

    if      (customId === `${PREFIX}_first`)    page = 1;
    else if (customId === `${PREFIX}_prev`)     page = Math.max(1, page - 1);
    else if (customId === `${PREFIX}_next`)     page = Math.min(totalPages, page + 1);
    else if (customId === `${PREFIX}_last`)     page = totalPages;
    else if (customId === `${PREFIX}_pageinfo`) {
        const modal = buildPageJumpModal(`${PREFIX}_modal_page`, `${PREFIX}_page_input`, page, totalPages);
        return interaction.showModal(modal);
    }

    return refreshQueueMessage(interaction, server, page, state);
}

export async function handleQueueModal(interaction) {
    const server = global.servers.get(interaction.guildId);
    const state  = getState(stateStore, interaction);
    if (!state) {
        return interaction.reply({ content: "Session expired. Run /queue again.", flags: MessageFlags.Ephemeral });
    }

    const raw  = interaction.fields.getTextInputValue(`${PREFIX}_page_input`);
    const page = Math.max(1, Math.min(state.totalPages, parseInt(raw) || state.page));

    return refreshQueueMessage(interaction, server, page, state);
}

async function refreshQueueMessage(interaction, server, page = 1, prevState = null) {
    if (!server.song_queue.length) {
        const payload = { content: "The queue is now empty.", components: [] };
        if (interaction.isButton() || (interaction.isModalSubmit() && interaction.isFromMessage())) {
            return interaction.update(payload);
        }
        return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
    }

    const result     = buildQueueMessage(server, page);
    const newState   = { ...(prevState ?? {}), page: result.page, totalPages: result.totalPages };
    const paginationRow = buildPaginationRow(PREFIX, result.page, result.totalPages);
    const controlRow    = buildControlRow(server);

    await sendOrUpdatePaginatedMessage(interaction, stateStore, newState, result.content, [paginationRow, controlRow]);
}
