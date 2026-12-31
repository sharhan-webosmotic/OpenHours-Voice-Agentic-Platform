import { SUGGESTED_AGENT_LANGUAGES } from '@clinicai/shared';

const NAMES: Readonly<Record<(typeof SUGGESTED_AGENT_LANGUAGES)[number], string>> = {
  'en-IN': 'English',
  'hi-IN': 'Hindi',
  'bn-IN': 'Bengali',
  'gu-IN': 'Gujarati',
  'kn-IN': 'Kannada',
  'ml-IN': 'Malayalam',
  'mr-IN': 'Marathi',
  'pa-IN': 'Punjabi',
  'ta-IN': 'Tamil',
  'te-IN': 'Telugu',
};

/** Languages by name, so nobody setting up a clinic has to know a language code. */
export const LANGUAGES = SUGGESTED_AGENT_LANGUAGES.map((tag) => ({ tag, name: NAMES[tag] }));
