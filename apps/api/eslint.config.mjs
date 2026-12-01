import baseConfig from '../../eslint.config.mjs';

export default [
  ...baseConfig,
  {
    // The Nest Logger ban (ADR-0052) is for libs; the app wires Nest to pino.
    rules: { 'no-restricted-imports': 'off' },
  },
];
