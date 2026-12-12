import {
    APIApplicationCommandOptionChoice,
    ChatInputCommandInteraction,
    GuildMember,
    MessageFlags,
    SlashCommandBuilder,
    VoiceBasedChannel,
} from 'discord.js';
import {
    AudioPlayerStatus,
    StreamType,
    VoiceConnectionStatus,
    createAudioPlayer,
    createAudioResource,
    entersState,
    joinVoiceChannel,
} from '@discordjs/voice';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import type { Server } from '../../types/Server';

export const VOICE_CHOICES: APIApplicationCommandOptionChoice<string>[] = [
    // Deadpan, Dramatic & Unhinged (US)
    { name: 'Guy (Classic Default)', value: 'en-US-GuyNeural' },
    { name: 'Christopher (Deep Serious Narrator)', value: 'en-US-ChristopherNeural' },
    { name: 'Steffan (News Anchor)', value: 'en-US-SteffanNeural' },
    { name: 'Roger (Old Guy)', value: 'en-US-RogerNeural' },
    { name: 'Eric (Deadpan)', value: 'en-US-EricNeural' },
    { name: 'Ana (Creepy Kid)', value: 'en-US-AnaNeural' },

    // English Accents
    { name: 'Ryan (British Guy)', value: 'en-GB-RyanNeural' },
    { name: 'Libby (British Girl)', value: 'en-GB-LibbyNeural' },
    { name: 'Maisie (British Kid)', value: 'en-GB-MaisieNeural' },
    { name: 'William (Aussie)', value: 'en-AU-WilliamNeural' },
    { name: 'Connor (Irish)', value: 'en-IE-ConnorNeural' },
    { name: 'Prabhat (Indian)', value: 'en-IN-PrabhatNeural' },
    { name: 'Abeo (Nigerian)', value: 'en-NG-AbeoNeural' },
    { name: 'Luke (South African)', value: 'en-ZA-LukeNeural' },

    // Foreign Voices Mangling English
    { name: 'Dmitry (Russian)', value: 'ru-RU-DmitryNeural' },
    { name: 'Svetlana (Russian Girl)', value: 'ru-RU-SvetlanaNeural' },
    { name: 'Henri (French)', value: 'fr-FR-HenriNeural' },
    { name: 'Conrad (German)', value: 'de-DE-ConradNeural' },
    { name: 'Diego (Italian)', value: 'it-IT-DiegoNeural' },
    { name: 'Jorge (Spanish / MX)', value: 'es-MX-JorgeNeural' },
    { name: 'Antonio (Brazilian)', value: 'pt-BR-AntonioNeural' },
    { name: 'Keita (Japanese Guy)', value: 'ja-JP-KeitaNeural' },
    { name: 'Nanami (Japanese Girl)', value: 'ja-JP-NanamiNeural' },
    { name: 'InJoon (Korean)', value: 'ko-KR-InJoonNeural' },
    { name: 'Yunxi (Chinese)', value: 'zh-CN-YunxiNeural' },
];

export const PITCH_CHOICES: APIApplicationCommandOptionChoice<string>[] = [
    { name: 'Demon (-50Hz)', value: '-50Hz' },
    { name: 'Deep (-25Hz)', value: '-25Hz' },
    { name: 'Normal (+0Hz)', value: '+0Hz' },
    { name: 'Squeaky (+25Hz)', value: '+25Hz' },
    { name: 'Chipmunk (+50Hz)', value: '+50Hz' },
];

export const SPEED_CHOICES: APIApplicationCommandOptionChoice<number>[] = [
    { name: 'Slurred (0.5x)', value: 0.5 },
    { name: 'Slow (0.75x)', value: 0.75 },
    { name: 'Normal (1.0x)', value: 1.0 },
    { name: 'Fast (1.5x)', value: 1.5 },
    { name: 'Auctioneer (2.0x)', value: 2.0 },
];

const pickRandom = <T>(arr: readonly APIApplicationCommandOptionChoice<T>[]): T =>
    arr[Math.floor(Math.random() * arr.length)].value;

export const data = new SlashCommandBuilder()
    .setName('tts')
    .setDescription('Converts Text to Speech using Edge TTS.')
    .addStringOption((opt) =>
        opt
            .setName('text')
            .setDescription('Text to convert to speech')
            .setRequired(true)
    )
    .addStringOption((opt) =>
        opt
            .setName('voice')
            .setDescription('Edge voice to use (default: Guy)')
            .setRequired(false)
            .addChoices(...VOICE_CHOICES)
    )
    .addStringOption((opt) =>
        opt
            .setName('pitch')
            .setDescription('Voice pitch (default: Normal)')
            .setRequired(false)
            .addChoices(...PITCH_CHOICES)
    )
    .addNumberOption((opt) =>
        opt
            .setName('speed')
            .setDescription('Speaking speed (default: Normal)')
            .setRequired(false)
            .addChoices(...SPEED_CHOICES)
    )
    .addBooleanOption((opt) =>
        opt
            .setName('blown_out')
            .setDescription('Crank volume to peaking Xbox 360 mic levels')
            .setRequired(false)
    )
    .addBooleanOption((opt) =>
        opt
            .setName('chaos')
            .setDescription('Randomize voice, pitch, and speed')
            .setRequired(false)
    );

export interface TtsPlaybackOptions {
    text: string;
    voice?: string;
    pitch?: string;
    rate?: number;
    blownOut?: boolean;
    chaos?: boolean;
}

export interface TtsPlaybackResult {
    voice: string;
    pitch: string;
    rate: number;
    blownOut: boolean;
}

export async function playTtsAudio(
    vc: VoiceBasedChannel,
    server: Server | undefined,
    options: TtsPlaybackOptions
): Promise<TtsPlaybackResult> {
    const chaos = Boolean(options.chaos);
    const blownOut = Boolean(options.blownOut);

    const voice = chaos ? pickRandom(VOICE_CHOICES) : (options.voice || 'en-US-GuyNeural');
    const pitch = chaos ? pickRandom(PITCH_CHOICES) : (options.pitch || '+0Hz');
    const rate = chaos ? pickRandom(SPEED_CHOICES) : (options.rate || 1.0);

    const tts = new MsEdgeTTS();
    await tts.setMetadata(voice, OUTPUT_FORMAT.WEBM_24KHZ_16BIT_MONO_OPUS);

    const { audioStream } = tts.toStream(options.text, { rate, pitch });

    const connection = joinVoiceChannel({
        channelId: vc.id,
        guildId: vc.guild.id,
        adapterCreator: vc.guild.voiceAdapterCreator,
    });

    await entersState(connection, VoiceConnectionStatus.Ready, 10_000);

    const player = createAudioPlayer();
    const resource = createAudioResource(audioStream, {
        inputType: StreamType.WebmOpus,
        inlineVolume: blownOut,
    });

    if (blownOut) {
        resource.volume?.setVolume(6.0);
    }

    connection.subscribe(player);
    player.play(resource);

    player.once(AudioPlayerStatus.Idle, () => {
        if (!server?.maintain_presence) {
            connection.destroy();
        }
    });

    return { voice, pitch, rate, blownOut };
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId || !(interaction.member instanceof GuildMember)) {
        await interaction.reply({
            content: 'This command can only be used inside a server.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const text = interaction.options.getString('text', true);
    const chaos = interaction.options.getBoolean('chaos') || false;
    const blownOut = interaction.options.getBoolean('blown_out') || false;
    const server = global.servers.get(interaction.guildId);

    const voiceOption = interaction.options.getString('voice') || undefined;
    const pitchOption = interaction.options.getString('pitch') || undefined;
    const rateOption = interaction.options.getNumber('speed') || undefined;

    const vc = interaction.member.voice.channel;
    if (!vc) {
        await interaction.reply({
            content: "You must be in a Voice Channel, I'm not gonna play this shit for no one.",
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
        const { voice, pitch, rate } = await playTtsAudio(vc, server, {
            text,
            voice: voiceOption,
            pitch: pitchOption,
            rate: rateOption,
            blownOut,
            chaos,
        });

        await interaction.editReply(`Playing TTS (\`${voice}\` | \`${pitch}\` | \`${rate}x\`${blownOut ? ' | **BLOWN OUT**' : ''})...`);
    } catch (error: unknown) {
        console.error('TTS error:', error);
        await interaction.editReply('Failed to synthesize or play TTS audio.');
    }
}
