import { describe, it, expect } from 'vitest';
import {
  detectSkillSignals,
  tokensFromPackageJson,
  tokensFromRequirements,
  isManifestName,
} from '../manifests';

const skills = (files: Parameters<typeof detectSkillSignals>[0]) =>
  [...new Set(detectSkillSignals(files).map((s) => s.skill))].sort();

describe('package.json parsing', () => {
  it('reads dependency names from every dependency section', () => {
    const pkg = JSON.stringify({
      dependencies: { pg: '^8.0.0', express: '^4' },
      devDependencies: { vitest: '^1' },
      peerDependencies: { react: '^18' },
    });
    expect(tokensFromPackageJson(pkg)).toEqual(expect.arrayContaining(['pg', 'express', 'vitest', 'react']));
  });

  it('returns nothing for invalid JSON (never throws)', () => {
    expect(tokensFromPackageJson('{ not json')).toEqual([]);
  });

  it('maps a Postgres driver to PostgreSQL + SQL', () => {
    const pkg = JSON.stringify({ dependencies: { pg: '^8' } });
    expect(skills([{ path: 'package.json', content: pkg }])).toEqual(['PostgreSQL', 'SQL']);
  });

  it('maps a multi-DB ORM to generic SQL only, not a specific database', () => {
    const pkg = JSON.stringify({ dependencies: { prisma: '^5', '@prisma/client': '^5' } });
    expect(skills([{ path: 'package.json', content: pkg }])).toEqual(['SQL']);
  });

  it('cites the exact file and the token that triggered each signal', () => {
    const pkg = JSON.stringify({ dependencies: { pg: '^8' } });
    const sigs = detectSkillSignals([{ path: 'package.json', content: pkg }]);
    const pgSig = sigs.find((s) => s.skill === 'PostgreSQL')!;
    expect(pgSig.path).toBe('package.json');
    expect(pgSig.token).toBe('pg');
  });

  it('ignores dependencies that are not on the allowlist', () => {
    const pkg = JSON.stringify({ dependencies: { express: '^4', lodash: '^4' } });
    expect(skills([{ path: 'package.json', content: pkg }])).toEqual([]);
  });
});

describe('requirements.txt parsing', () => {
  it('strips version specifiers, extras, and comments', () => {
    const req = '# db\npsycopg2-binary==2.9.9\nscikit-learn>=1.3\nfastapi[all]==0.1\n-e .\n';
    expect(tokensFromRequirements(req)).toEqual(expect.arrayContaining(['psycopg2-binary', 'scikit-learn', 'fastapi']));
  });

  it('maps psycopg2 to PostgreSQL and sklearn to Machine Learning', () => {
    const req = 'psycopg2==2.9\nscikit-learn==1.3\n';
    expect(skills([{ path: 'requirements.txt', content: req }])).toEqual(['Machine Learning', 'PostgreSQL', 'SQL']);
  });
});

describe('Dockerfile / compose parsing', () => {
  it('detects a postgres service image and the Docker skill itself', () => {
    const compose = 'services:\n  db:\n    image: postgres:16\n  cache:\n    image: redis:7\n';
    expect(skills([{ path: 'docker-compose.yml', content: compose }])).toEqual(
      expect.arrayContaining(['PostgreSQL', 'SQL', 'Redis', 'Docker']),
    );
  });

  it('does not false-match a token inside an unrelated word', () => {
    // "pg" must not be found inside "upgrade"; a bare Dockerfile yields only Docker.
    const df = 'FROM node:20\nRUN npm upgrade\n';
    expect(skills([{ path: 'Dockerfile', content: df }])).toEqual(['Docker']);
  });
});

describe('.sql files', () => {
  it('a .sql file is direct evidence of SQL', () => {
    expect(skills([{ path: 'schema.sql', content: 'CREATE TABLE x();' }])).toEqual(['SQL']);
  });
});

describe('deduplication across files', () => {
  it('does not emit the same skill twice for the same file', () => {
    const pkg = JSON.stringify({ dependencies: { pg: '^8', 'pg-promise': '^11' } });
    const sigs = detectSkillSignals([{ path: 'package.json', content: pkg }]);
    const pgCount = sigs.filter((s) => s.skill === 'PostgreSQL' && s.path === 'package.json').length;
    expect(pgCount).toBe(1);
  });
});

describe('isManifestName', () => {
  it('recognises the manifest files we fetch', () => {
    expect(isManifestName('package.json')).toBe(true);
    expect(isManifestName('requirements.txt')).toBe(true);
    expect(isManifestName('Dockerfile')).toBe(true);
    expect(isManifestName('schema.sql')).toBe(true);
    expect(isManifestName('README.md')).toBe(false);
  });
});
