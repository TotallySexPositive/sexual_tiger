import { SlashCommandBuilder, MessageFlags } from 'discord.js';

const _arrayShuffle = require('array-shuffle');
const shuffle = typeof _arrayShuffle === 'function' ? _arrayShuffle : _arrayShuffle.default;
import * as DAL from "../../dal";
import * as UTIL from "../../utils";

export const data = new SlashCommandBuilder()
    .setName('shuffle')
    .setDescription("Shuffle the current song queue or replace with a shuffled playlist.")
    .addStringOption(opt => opt
        .setName('playlist')
        .setDescription('Playlist name or ID to shuffle and play. Omit to shuffle current queue.')
        .setRequired(false));

export async function shufflePlaylistByIdentifier(interaction, playlist_identifier) {
    const server = global.servers.get(interaction.guildId);
    if (!server) {
        return interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
    }

    const vc = interaction.member?.voice?.channel;
    if (!vc) {
        return interaction.reply({ content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.", flags: MessageFlags.Ephemeral });
    }

    const { err, songs } = DAL.getSongsByPlaylistIdentifier(playlist_identifier);

    if (err) {
        return interaction.reply({ content: "Unknown error occured while fetching playlist songs.", flags: MessageFlags.Ephemeral });
    } else if (songs === undefined || songs.length == 0) {
        return interaction.reply({ content: "This playlist has no songs, you suck as a DJ.", flags: MessageFlags.Ephemeral });
    }

    server.song_queue = shuffle(songs);
    if (interaction.isMessageComponent?.()) {
        await interaction.deferUpdate();
    } else {
        await interaction.reply({ content: "Shuffled and playing playlist.", flags: MessageFlags.Ephemeral });
    }
    UTIL.playAudio(interaction, vc, server);
}

export function shuffleQueue(server) {
    server.song_queue = shuffle(server.song_queue);
}

export async function execute(interaction) {
    const server = global.servers.get(interaction.guildId);
    const vc = interaction.member?.voice?.channel;
    const playlist_identifier = interaction.options.getString('playlist');

    if (playlist_identifier) {
        return shufflePlaylistByIdentifier(interaction, playlist_identifier);
    }

    if (!server) {
        return interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
    }

    if (!vc) {
        return interaction.reply({ content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.", flags: MessageFlags.Ephemeral });
    }

    shuffleQueue(server);
    return interaction.reply("Shuffled the remaining songs in the queue.");
}
