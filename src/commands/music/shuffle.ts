import {
    ChatInputCommandInteraction,
    GuildMember,
    MessageComponentInteraction,
    MessageFlags,
    SlashCommandBuilder,
} from 'discord.js';
import arrayShuffle from 'array-shuffle';
import { Server } from '../../types/Server'
import * as DAL from '../../dal';
import * as UTIL from '../../utils';
import arrayToShuffled from 'array-shuffle';

export const data = new SlashCommandBuilder()
    .setName('shuffle')
    .setDescription('Shuffle the current song queue or replace with a shuffled playlist.')
    .addStringOption((opt) =>
        opt
            .setName('playlist')
            .setDescription('Playlist name or ID to shuffle and play. Omit to shuffle current queue.')
            .setRequired(false)
    );

export async function shufflePlaylistByIdentifier(
    interaction: ChatInputCommandInteraction | MessageComponentInteraction,
    playlist_identifier: string
): Promise<void> {
    if (!interaction.guildId || !(interaction.member instanceof GuildMember)) {
        await interaction.reply({
            content: 'This command can only be used in a server.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const server = global.servers.get(interaction.guildId);
    if (!server) {
        await interaction.reply({
            content: 'Server audio state is not initialized.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const vc = interaction.member.voice.channel;
    if (!vc) {
        await interaction.reply({
            content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.",
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const { err, songs } = DAL.getSongsByPlaylistIdentifier(playlist_identifier);

    if (err) {
        await interaction.reply({
            content: 'Unknown error occured while fetching playlist songs.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    if (songs === undefined || songs.length === 0) {
        await interaction.reply({
            content: 'This playlist has no songs, you suck as a DJ.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    server.song_queue = arrayToShuffled(songs);

    if (interaction.isMessageComponent()) {
        await interaction.deferUpdate();
    } else {
        await interaction.reply({
            content: 'Shuffled and playing playlist.',
            flags: MessageFlags.Ephemeral,
        });
    }

    await UTIL.playAudio(interaction, vc, server);
}

export function shuffleQueue(server: Server): void {
    server.song_queue = arrayToShuffled(server.song_queue);
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const playlist_identifier = interaction.options.getString('playlist');

    if (playlist_identifier) {
        await shufflePlaylistByIdentifier(interaction, playlist_identifier);
        return;
    }

    if (!interaction.guildId || !(interaction.member instanceof GuildMember)) {
        await interaction.reply({
            content: 'This command can only be used in a server.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const server = global.servers.get(interaction.guildId);
    if (!server) {
        await interaction.reply({
            content: 'Server audio state is not initialized.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const vc = interaction.member.voice.channel;
    if (!vc) {
        await interaction.reply({
            content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.",
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    shuffleQueue(server);
    await interaction.reply('Shuffled the remaining songs in the queue.');
}