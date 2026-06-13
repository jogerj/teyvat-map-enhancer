export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // Allow 'tune' as a type (used historically in this repo)
    'type-enum': [
      2,
      'always',
      [
        'build',
        'chore',
        'ci',
        'docs',
        'feat',
        'fix',
        'perf',
        'refactor',
        'revert',
        'style',
        'test',
        'tune',
      ],
    ],
    // Subject case is not enforced — allow lowercase or sentence
    'subject-case': [0],
  },
};
