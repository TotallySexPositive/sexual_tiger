import fs from 'node:fs';
import {
    ChatInputCommandInteraction,
    PermissionFlagsBits,
    SlashCommandBuilder,
} from 'discord.js';
import * as DAL from '../../dal';
import * as UTIL from '../../utils';

export const data = new SlashCommandBuilder()
    .setName('clean_db')
    .setDescription('Deletes all Song entries from the DB where the source file no longer exists.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!(await UTIL.requireGuildAdmin(interaction))) {
        return;
    }

    const { err: s_err, songs } = DAL.getAllSongs();
    if (s_err || !songs) {
        console.log('Failed to get songs');
        return;
    }

    songs.forEach((song) => {
        if (!fs.existsSync(song.source)) {
            const { err: d_err } = DAL.deleteSongById(song.song_id);
            if (d_err) {
                console.log(`Failed to delete ${song.song_id}`);
                console.log(d_err);
            }
        }
    });
}
