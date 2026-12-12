import fs from 'node:fs';
import Database from 'better-sqlite3';
import {
    ChatInputCommandInteraction,
    PermissionFlagsBits,
    SlashCommandBuilder,
} from 'discord.js';
import * as UTIL from '../../utils';

export const data = new SlashCommandBuilder()
    .setName('build_table')
    .setDescription('Builds the sql table structure for first time setup.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(interaction?: ChatInputCommandInteraction): Promise<void> {
    if (interaction && !(await UTIL.requireGuildAdmin(interaction))) {
        return;
    }

    const db = new Database('playlists.sql');
    try {
        const buildIt = fs.readFileSync('build.sql', 'utf8');
        db.exec(buildIt);
    } finally {
        db.close();
    }

    if (interaction) {
        await interaction.reply('Database tables built.');
    }
}
