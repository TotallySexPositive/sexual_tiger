import {
    ChatInputCommandInteraction,
    GuildMember,
    MessageFlags,
    SlashCommandBuilder,
} from 'discord.js';
import * as DAL from '../../dal';
import * as UTIL from '../../utils';

export const data = new SlashCommandBuilder()
    .setName('wii')
    .setDescription('Induce anxiety by playing some Wii music......');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (!interaction.guildId || !(interaction.member instanceof GuildMember)) {
        await interaction.editReply('This command can only be used inside a server.');
        return;
    }

    const server = global.servers.get(interaction.guildId);
    const vc = interaction.member.voice.channel;

    if (!vc) {
        await interaction.editReply("You must be in a Voice Channel, I'm not gonna play this shit for no one.");
        return;
    }

    if (!server) {
        await interaction.editReply('Server audio state is not initialized.');
        return;
    }

    const anxiety: number[] = [2058, 2059, 2117, 2328, 2329, 2331, 2332, 2333, 2334];
    const song_identifier = anxiety[(anxiety.length * Math.random()) | 0];

    const { err, song } = DAL.findSongByIdentifier(song_identifier);

    if (err) {
        await interaction.editReply('An error occured while searching for song.');
        return;
    }

    if (song === undefined) {
        await interaction.editReply('Wii broke because it couldnt find an internally defined id. Oops?');
        return;
    }

    server.song_queue = [song];
    await UTIL.playAudio(interaction, vc, server, false);
    await interaction.deleteReply();
}