import type { ButtonInteraction, ChatInputCommandInteraction, StringSelectMenuInteraction } from 'discord.js';
import { MessageFlags } from 'discord.js';
import * as DAL from "../../../dal";
import * as UTIL from "../../../utils";

export async function playPlaylistByIdentifier(
    interaction: ChatInputCommandInteraction | StringSelectMenuInteraction | ButtonInteraction,
    playlist_identifier: string
) {
    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        return interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
    }

    const vc = (interaction.member as any)?.voice?.channel;
    if (!vc) {
        return interaction.reply({ content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.", flags: MessageFlags.Ephemeral });
    }

    const result = DAL.getSongsByPlaylistIdentifier(playlist_identifier) as any;

    if (result.err) {
        return interaction.reply({ content: "Unknown error occured while fetching playlist songs.", flags: MessageFlags.Ephemeral });
    } else if (result.songs === undefined || result.songs.length == 0) {
        return interaction.reply({ content: "This playlist has no songs, you suck as a DJ.", flags: MessageFlags.Ephemeral });
    }

    server.song_queue = result.songs;
    if (interaction.isMessageComponent()) {
        await interaction.deferUpdate();
    } else {
        await interaction.reply({
            content: 'Done.',
            flags: MessageFlags.Ephemeral,
        });
    }
    UTIL.playAudio(interaction, vc, server);
}

export async function execute(interaction: ChatInputCommandInteraction) {
    const playlist_identifier = interaction.options.getString('playlist')!;
    return playPlaylistByIdentifier(interaction, playlist_identifier);
}
