import { MessageFlags } from 'discord.js';
import type { ChatInputCommandInteraction, GuildMember } from 'discord.js';
import * as DAL from "../../../dal";
import type { CustomNodeJsGlobal } from "../../../types/CustomNodeJsGlobal";
import type { Song } from "../../../types/Song";

declare const global: CustomNodeJsGlobal;

/**
 * Queues all songs from a playlist onto the guild's song queue.
 */
export async function execute(interaction: ChatInputCommandInteraction) {
    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        return interaction.reply({
            content: "This command can only be used in a server.",
            flags: MessageFlags.Ephemeral,
        });
    }

    const vc = (interaction.member as GuildMember | null)?.voice?.channel;
    if (!vc) {
        return interaction.reply({
            content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.",
            flags: MessageFlags.Ephemeral,
        });
    }

    const playlist_identifier = interaction.options.getString('playlist', true);
    const result = DAL.getSongsByPlaylistIdentifier(playlist_identifier) as { err?: Error; songs?: Song[] };

    if (result.err) {
        return interaction.reply({
            content: "Unknown error occured while fetching playlist songs.",
            flags: MessageFlags.Ephemeral,
        });
    }

    if (!result.songs || result.songs.length === 0) {
        return interaction.reply({
            content: "This playlist has no songs, you suck as a DJ.",
            flags: MessageFlags.Ephemeral,
        });
    }

    server.song_queue = server.song_queue.concat(result.songs);

    const count = result.songs.length;
    await interaction.reply({
        content: `Added ${count} song${count === 1 ? '' : 's'} to the queue.`,
        flags: MessageFlags.Ephemeral,
    });
}
