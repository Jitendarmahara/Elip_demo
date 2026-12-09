// Reads dependency manifests and infers verifiable skill signals from them. This is the fix
// for the blind spot where a skill (PostgreSQL, SQL, ML) is real but invisible to GitHub's
// language detector: you use Postgres through a driver, which leaves no .sql files. A
// dependency on `pg` or `psycopg2` IS evidence — it links to the exact file that proves it.
//
// Honest by construction: only tokens on an explicit allowlist map to a skill; anything
// unrecognised is ignored (never guessed). Postgres-specific drivers map to PostgreSQL;
// multi-database ORMs map only to the generic SQL skill, because the manifest alone does not
// say which database they point at.

export interface ManifestFile {
  /** file name as it sits in the repo root, e.g. "package.json" */
  path: string;
  content: string;
}

export interface SkillSignal {
  skill: string;
  /** the manifest the signal came from, for a re-checkable citation */
  path: string;
  /** why: the exact dependency/image token that triggered it */
  token: string;
}

// dependency token (lowercased, version-stripped) -> canonical skills.
// Keep this curated and conservative; an unknown token contributes nothing.
const DEP_SKILLS: Record<string, string[]> = {
  // Postgres-specific drivers — safe to claim PostgreSQL.
  pg: ['PostgreSQL', 'SQL'],
  'pg-promise': ['PostgreSQL', 'SQL'],
  'pg-native': ['PostgreSQL', 'SQL'],
  postgres: ['PostgreSQL', 'SQL'],
  'postgres.js': ['PostgreSQL', 'SQL'],
  'node-postgres': ['PostgreSQL', 'SQL'],
  psycopg2: ['PostgreSQL', 'SQL'],
  'psycopg2-binary': ['PostgreSQL', 'SQL'],
  psycopg: ['PostgreSQL', 'SQL'],
  asyncpg: ['PostgreSQL', 'SQL'],
  pgvector: ['PostgreSQL', 'Vector search'],
  'pgvector.sqlalchemy': ['PostgreSQL', 'Vector search'],
  // Other SQL databases — specific.
  mysql: ['MySQL', 'SQL'],
  mysql2: ['MySQL', 'SQL'],
  pymysql: ['MySQL', 'SQL'],
  aiomysql: ['MySQL', 'SQL'],
  mariadb: ['MySQL', 'SQL'],
  sqlite3: ['SQLite', 'SQL'],
  'better-sqlite3': ['SQLite', 'SQL'],
  aiosqlite: ['SQLite', 'SQL'],
  // Multi-DB ORMs / query builders — generic SQL only (DB not knowable from the manifest).
  typeorm: ['SQL'],
  sequelize: ['SQL'],
  knex: ['SQL'],
  'drizzle-orm': ['SQL'],
  prisma: ['SQL'],
  '@prisma/client': ['SQL'],
  'mikro-orm': ['SQL'],
  '@mikro-orm/core': ['SQL'],
  objection: ['SQL'],
  sqlalchemy: ['SQL'],
  sqlmodel: ['SQL'],
  alembic: ['SQL'],
  'django': ['SQL'],
  // NoSQL / cache.
  mongodb: ['MongoDB'],
  mongoose: ['MongoDB'],
  pymongo: ['MongoDB'],
  motor: ['MongoDB'],
  redis: ['Redis'],
  ioredis: ['Redis'],
  // Machine learning.
  'scikit-learn': ['Machine Learning'],
  sklearn: ['Machine Learning'],
  torch: ['Machine Learning'],
  pytorch: ['Machine Learning'],
  tensorflow: ['Machine Learning'],
  'tensorflow-gpu': ['Machine Learning'],
  keras: ['Machine Learning'],
  xgboost: ['Machine Learning'],
  lightgbm: ['Machine Learning'],
  catboost: ['Machine Learning'],
  transformers: ['Machine Learning'],
  spacy: ['Machine Learning'],
  nltk: ['Machine Learning'],
  // Data engineering.
  pandas: ['Data engineering'],
  numpy: ['Data engineering'],
  polars: ['Data engineering'],
  pyspark: ['Data engineering'],
  dask: ['Data engineering'],
  // LLM application frameworks.
  openai: ['LLM applications'],
  anthropic: ['LLM applications'],
  langchain: ['LLM applications'],
  'langchain-core': ['LLM applications'],
  litellm: ['LLM applications'],
  instructor: ['LLM applications'],
  cohere: ['LLM applications'],
  // Retrieval / vector search (RAG).
  'llama-index': ['LLM applications', 'RAG'],
  llama_index: ['LLM applications', 'RAG'],
  llamaindex: ['LLM applications', 'RAG'],
  pinecone: ['Vector search', 'RAG'],
  'pinecone-client': ['Vector search', 'RAG'],
  weaviate: ['Vector search', 'RAG'],
  'weaviate-client': ['Vector search', 'RAG'],
  chromadb: ['Vector search', 'RAG'],
  'qdrant-client': ['Vector search', 'RAG'],
  faiss: ['Vector search', 'RAG'],
  'faiss-cpu': ['Vector search', 'RAG'],
  // Queues / streaming.
  kafkajs: ['Message queues'],
  'kafka-python': ['Message queues'],
  bullmq: ['Message queues'],
  celery: ['Message queues'],
  amqplib: ['Message queues'],
  pika: ['Message queues'],
};

// Container image name -> skills, for Dockerfile / docker-compose.
const IMAGE_SKILLS: Record<string, string[]> = {
  postgres: ['PostgreSQL', 'SQL'],
  mysql: ['MySQL', 'SQL'],
  mariadb: ['MySQL', 'SQL'],
  mongo: ['MongoDB'],
  redis: ['Redis'],
};

/** package.json: dependency names across all dependency sections (precise — JSON keys). */
export function tokensFromPackageJson(content: string): string[] {
  let json: any;
  try {
    json = JSON.parse(content);
  } catch {
    return [];
  }
  const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
  const names = new Set<string>();
  for (const s of sections) {
    const obj = json?.[s];
    if (obj && typeof obj === 'object') for (const k of Object.keys(obj)) names.add(k.toLowerCase());
  }
  return [...names];
}

/** requirements.txt: one package per line; strip version/extras/markers. */
export function tokensFromRequirements(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('-'))
    .map((l) => l.split(/[<>=!~;\[ ]/)[0]!.trim().toLowerCase())
    .filter(Boolean);
}

/** pyproject.toml: best-effort — collect any allowlisted token that appears as a whole word. */
export function tokensFromPyproject(content: string): string[] {
  return wholeWordTokens(content, Object.keys(DEP_SKILLS));
}

function wholeWordTokens(content: string, candidates: string[]): string[] {
  const lower = content.toLowerCase();
  const out: string[] = [];
  for (const tok of candidates) {
    // whole-word match so "pg" can't match inside "upgrade" or "pg_dump".
    const re = new RegExp(`(?:^|[^a-z0-9_.-])${escapeRe(tok)}(?:$|[^a-z0-9_.-])`, 'i');
    if (re.test(lower)) out.push(tok);
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function basename(path: string): string {
  const parts = path.split('/');
  return (parts[parts.length - 1] ?? path).toLowerCase();
}

/** The whole job: given the manifest files read from a repo, return the skill signals. */
export function detectSkillSignals(files: ManifestFile[]): SkillSignal[] {
  const out: SkillSignal[] = [];
  const push = (skill: string, path: string, token: string): void => {
    if (!out.some((s) => s.skill === skill && s.path === path)) out.push({ skill, path, token });
  };

  for (const f of files) {
    const name = basename(f.path);
    let tokens: string[] = [];
    if (name === 'package.json') tokens = tokensFromPackageJson(f.content);
    else if (name === 'requirements.txt' || name.startsWith('requirements')) tokens = tokensFromRequirements(f.content);
    else if (name === 'pyproject.toml' || name === 'poetry.lock' || name === 'pipfile') tokens = tokensFromPyproject(f.content);
    else if (name === 'dockerfile' || name === 'docker-compose.yml' || name === 'docker-compose.yaml' || name === 'compose.yml' || name === 'compose.yaml') {
      for (const img of wholeWordTokens(f.content, Object.keys(IMAGE_SKILLS))) {
        for (const skill of IMAGE_SKILLS[img]!) push(skill, f.path, img);
      }
      push('Docker', f.path, 'Dockerfile');
      continue;
    } else if (name.endsWith('.sql')) {
      push('SQL', f.path, f.path);
      continue;
    } else {
      continue;
    }

    for (const tok of tokens) {
      const skills = DEP_SKILLS[tok];
      if (skills) for (const skill of skills) push(skill, f.path, tok);
    }
  }
  return out;
}

/** The manifest files worth fetching from a repo root (and nested compose/sql are fine too). */
export const MANIFEST_FILES = [
  'package.json',
  'requirements.txt',
  'pyproject.toml',
  'Pipfile',
  'Dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
];

export function isManifestName(name: string): boolean {
  const n = name.toLowerCase();
  return MANIFEST_FILES.map((m) => m.toLowerCase()).includes(n) || n.endsWith('.sql');
}
