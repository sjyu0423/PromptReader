export const BROWSER = 'browser-tts';
export const MACOS = 'macos-say-wav-v1';
export const ELEVEN = 'elevenlabs';
export const KOKORO = 'kokoro-v1.0-fp16';
export const MODELS = {
  eleven_flash_v2_5: 'Eleven Flash v2.5',
  eleven_multilingual_v2: 'Eleven Multilingual v2',
  eleven_v3: 'Eleven v3',
};
export const DEFAULT_MODEL = 'eleven_flash_v2_5';
export const PREVIEW_TEXT = 'A clear voice makes the journey easier as we follow the lantern-lit path.';
export const VOICE_SETTINGS = { stability: 0.5, similarity_boost: 0.75, style: 0, use_speaker_boost: true };

export const providerId = value => [KOKORO, ELEVEN].includes(value) ? value : MACOS;
export const voicePreferenceKey = provider => provider === BROWSER ? 'browserVoice' : provider === KOKORO ? 'kokoroVoice' : provider === ELEVEN ? 'elevenVoice' : 'voice';
export const modelId = value => Object.hasOwn(MODELS, value) ? value : DEFAULT_MODEL;

export function voiceSettings(model, value) {
  const unit = key => typeof value?.[key] === 'number' && value[key] >= 0 && value[key] <= 1
    ? value[key] : VOICE_SETTINGS[key];
  const stability = unit('stability');
  if (model === 'eleven_v3') {
    return { stability: Math.round(stability * 2) / 2 };
  }
  return { stability, similarity_boost: unit('similarity_boost'), style: unit('style'),
    use_speaker_boost: typeof value?.use_speaker_boost === 'boolean' ? value.use_speaker_boost : true, speed: 1 };
}
