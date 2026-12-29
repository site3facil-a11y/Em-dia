/**
 * Gerenciador do Banco de Dados SQLite em WebAssembly (sql.js)
 * com persistência automática no IndexedDB, migrações versionadas,
 * suporte a centavos (INTEGER) e integridade relacional com transações
 */
import initSqlJs, { Database } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { getHojeIso } from '../utils/dates';
import { dividirEmParcelas } from '../utils/finance';
import {
  exportarOuCompartilharArquivo,
  salvarArquivoNoDispositivo,
  salvarNoGoogleDrive,
  enviarPorEmail,
} from '../utils/fileExport';

export const DB_NAME = 'contas_a_pagar_db';
export const IDB_STORE = 'sqlite_store';
export const IDB_KEY = 'sqlite_binary';
export const IDB_BACKUP_KEY = 'em_dia_backup_pre_migracao';
export const SCHEMA_VERSAO_ATUAL = 12;

let dbInstance: Database | null = null;
let initPromise: Promise<Database> | null = null;

export class DatabaseInitError extends Error {
  etapa: string;
  detalheStack?: string;

  constructor(etapa: string, originalError: any) {
    const msg = originalError?.message || String(originalError || '');
    super(`Falha na etapa: ${etapa} - ${msg}`);
    this.name = 'DatabaseInitError';
    this.etapa = etapa;
    this.detalheStack = originalError?.stack || this.stack;
  }
}

// Helper para IndexedDB nativo (persistência local offline)
function openIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function salvarNoIndexedDB(data: Uint8Array): Promise<void> {
  try {
    const idb = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.put(data, IDB_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.error('Erro ao salvar SQLite no IndexedDB:', err);
  }
}

export async function carregarDoIndexedDB(): Promise<Uint8Array | null> {
  try {
    const idb = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => {
        const result = req.result;
        if (result && result instanceof Uint8Array) {
          resolve(result);
        } else if (result && result.buffer) {
          resolve(new Uint8Array(result));
        } else {
          resolve(null);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Nenhum dado prévio no IndexedDB:', err);
    return null;
  }
}

export async function salvarBackupPreMigracao(bytes: Uint8Array): Promise<void> {
  try {
    const idb = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.put(bytes, IDB_BACKUP_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Aviso ao registrar backup de segurança pré-migração:', err);
  }
}

export async function carregarBackupPreMigracao(): Promise<Uint8Array | null> {
  try {
    const idb = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_BACKUP_KEY);
      req.onsuccess = () => {
        const result = req.result;
        if (result && result instanceof Uint8Array) resolve(result);
        else if (result && result.buffer) resolve(new Uint8Array(result));
        else resolve(null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export function colunaExiste(db: Database, tabela: string, coluna: string): boolean {
  try {
    const res = db.exec(`PRAGMA table_info(${tabela});`);
    if (!res[0] || !res[0].values) return false;
    return res[0].values.some((row) => row[1] === coluna);
  } catch {
    return false;
  }
}

export function adicionarColunaSeNaoExistir(
  db: Database,
  tabela: string,
  coluna: string,
  tipoDef: string
) {
  if (!colunaExiste(db, tabela, coluna)) {
    db.run(`ALTER TABLE ${tabela} ADD COLUMN ${coluna} ${tipoDef};`);
  }
}

/**
 * Retorna a versão atual do schema através da tabela meta ou PRAGMA user_version
 */
export function obterVersaoSchema(db: Database): number {
  try {
    const resMeta = db.exec("SELECT valor FROM meta WHERE chave = 'schema_version';");
    if (resMeta[0]?.values[0]?.[0]) {
      return parseInt(String(resMeta[0].values[0][0]), 10) || 0;
    }
  } catch {}

  try {
    const resVer = db.exec('PRAGMA user_version;');
    return (resVer[0]?.values[0]?.[0] as number) || 0;
  } catch {
    return 0;
  }
}

/**
 * Atualiza a versão do schema na tabela meta e no PRAGMA user_version
 */
export function definirVersaoSchema(db: Database, versao: number): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS meta (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );
  `);
  db.run("INSERT OR REPLACE INTO meta (chave, valor) VALUES ('schema_version', ?);", [String(versao)]);
  db.run(`PRAGMA user_version = ${versao};`);
}

/**
 * Cria a estrutura base do schema com foreign keys ativas
 */
export function criarSchema(db: Database) {
  db.run(`
    CREATE TABLE IF NOT EXISTS meta (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS categorias (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL UNIQUE,
      cor TEXT NOT NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS contas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      descricao TEXT NOT NULL,
      categoria_id INTEGER NOT NULL,
      valor_total INTEGER NOT NULL, -- em centavos
      tipo TEXT NOT NULL CHECK(tipo IN ('unica', 'recorrente', 'parcelada')),
      forma_pagamento TEXT NOT NULL DEFAULT 'Geral',
      observacoes TEXT,
      data_criacao TEXT NOT NULL,
      frequencia_recorrencia TEXT,
      dia_base INTEGER,
      FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE RESTRICT
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS parcelas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conta_id INTEGER NOT NULL,
      numero_parcela INTEGER NOT NULL,
      total_parcelas INTEGER NOT NULL,
      valor INTEGER NOT NULL, -- em centavos
      data_vencimento TEXT NOT NULL,
      data_pagamento TEXT,
      status TEXT NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente', 'pago')),
      valor_pago INTEGER, -- em centavos
      FOREIGN KEY (conta_id) REFERENCES contas(id) ON DELETE CASCADE
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS cofrinhos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      valor_meta INTEGER NOT NULL, -- em centavos
      total_parcelas INTEGER NOT NULL DEFAULT 1,
      valor_parcela INTEGER NOT NULL DEFAULT 0, -- em centavos
      data_inicio TEXT NOT NULL,
      concluido INTEGER NOT NULL DEFAULT 0,
      data_criacao TEXT NOT NULL
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS cofrinho_depositos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cofrinho_id INTEGER NOT NULL,
      valor INTEGER NOT NULL, -- em centavos (positivo = depósito, negativo = retirada)
      data_deposito TEXT NOT NULL,
      observacao TEXT,
      conta_vinculada_id INTEGER,
      FOREIGN KEY (cofrinho_id) REFERENCES cofrinhos(id) ON DELETE CASCADE
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS notificacoes_enviadas (
      chave TEXT PRIMARY KEY,
      parcela_id INTEGER,
      data_vencimento TEXT,
      enviada_em TEXT
    );
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS receitas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      descricao TEXT NOT NULL,
      valor INTEGER NOT NULL, -- em centavos
      data TEXT NOT NULL, -- YYYY-MM-DD
      observacoes TEXT,
      tipo TEXT NOT NULL DEFAULT 'unica',
      status TEXT NOT NULL DEFAULT 'recebido',
      numero_parcela INTEGER NOT NULL DEFAULT 1,
      total_parcelas INTEGER NOT NULL DEFAULT 1,
      recorrencia_id INTEGER,
      data_criacao TEXT NOT NULL
    );
  `);

  // Garante colunas novas mesmo se a tabela receitas já existia na versão anterior
  try {
    const colunasReceitas = db.exec('PRAGMA table_info(receitas);');
    const nomesColunas = (colunasReceitas[0]?.values || []).map((c: any) => c[1]);
    if (!nomesColunas.includes('tipo')) {
      db.run("ALTER TABLE receitas ADD COLUMN tipo TEXT NOT NULL DEFAULT 'unica';");
    }
    if (!nomesColunas.includes('status')) {
      db.run("ALTER TABLE receitas ADD COLUMN status TEXT NOT NULL DEFAULT 'recebido';");
    }
    if (!nomesColunas.includes('numero_parcela')) {
      db.run("ALTER TABLE receitas ADD COLUMN numero_parcela INTEGER NOT NULL DEFAULT 1;");
    }
    if (!nomesColunas.includes('total_parcelas')) {
      db.run("ALTER TABLE receitas ADD COLUMN total_parcelas INTEGER NOT NULL DEFAULT 1;");
    }
    if (!nomesColunas.includes('recorrencia_id')) {
      db.run("ALTER TABLE receitas ADD COLUMN recorrencia_id INTEGER;");
    }
  } catch (err) {
    console.warn('Aviso ao verificar colunas de receitas:', err);
  }

  // Índices para otimização de consultas críticas
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_parcelas_vencimento ON parcelas(data_vencimento);
    CREATE INDEX IF NOT EXISTS idx_parcelas_status ON parcelas(status);
    CREATE INDEX IF NOT EXISTS idx_parcelas_conta ON parcelas(conta_id);
    CREATE INDEX IF NOT EXISTS idx_parcelas_venc_status ON parcelas(data_vencimento, status);
    CREATE INDEX IF NOT EXISTS idx_contas_tipo ON contas(tipo);
    CREATE INDEX IF NOT EXISTS idx_contas_categoria ON contas(categoria_id);
    CREATE INDEX IF NOT EXISTS idx_cofrinho_depositos_cid ON cofrinho_depositos(cofrinho_id);
    CREATE INDEX IF NOT EXISTS idx_receitas_data ON receitas(data);
    CREATE INDEX IF NOT EXISTS idx_receitas_status ON receitas(status);
  `);
}

/**
 * Executa as migrações numeradas sequencialmente sem perder dados
 */
export function executarMigracoes(db: Database) {
  // Desativa temporariamente foreign_keys para alterar schemas
  db.run('PRAGMA foreign_keys = OFF;');

  let versao = obterVersaoSchema(db);

  // Se o banco existe mas meta/user_version estava zerado
  if (versao === 0) {
    const checkTabelas = db.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('contas', 'parcelas', 'categorias');"
    );
    if ((checkTabelas[0]?.values?.length || 0) > 0) {
      versao = 1;
    }
  }

  // Cria estrutura base
  criarSchema(db);

  // Migração 1: Adição de colunas essenciais
  if (versao < 1) {
    adicionarColunaSeNaoExistir(db, 'contas', 'forma_pagamento', "TEXT NOT NULL DEFAULT 'Geral'");
    adicionarColunaSeNaoExistir(db, 'contas', 'observacoes', 'TEXT');
    adicionarColunaSeNaoExistir(db, 'contas', 'data_criacao', `TEXT NOT NULL DEFAULT '${getHojeIso()}'`);
    adicionarColunaSeNaoExistir(db, 'contas', 'frequencia_recorrencia', 'TEXT');
    adicionarColunaSeNaoExistir(db, 'contas', 'dia_base', 'INTEGER');
    adicionarColunaSeNaoExistir(db, 'parcelas', 'valor_pago', 'INTEGER');
    versao = 1;
    definirVersaoSchema(db, 1);
  }

  // Migração 2: Conversão de valores monetários float para centavos (INTEGER)
  // Totalmente idempotente e controlada por schema_version
  if (versao < 2) {
    try {
      // Verifica se existem valores reais que precisem ser multiplicados por 100
      db.run(`
        UPDATE parcelas 
        SET valor = CAST(ROUND(valor * 100) AS INTEGER),
            valor_pago = CASE WHEN valor_pago IS NOT NULL THEN CAST(ROUND(valor_pago * 100) AS INTEGER) ELSE NULL END
        WHERE typeof(valor) = 'real' OR (valor < 500000 AND typeof(valor) = 'integer' AND valor % 1 != 0);
      `);

      db.run(`
        UPDATE contas 
        SET valor_total = CAST(ROUND(valor_total * 100) AS INTEGER)
        WHERE typeof(valor_total) = 'real';
      `);
      versao = 2;
      definirVersaoSchema(db, 2);
    } catch (err: any) {
      console.warn('Aviso na etapa de migração para centavos (versão 2):', err);
      versao = 2;
      definirVersaoSchema(db, 2);
    }
  }

  // Migração 3: Elimina status 'atrasado' gravado (status no banco é estritamente 'pendente' ou 'pago')
  if (versao < 3) {
    try {
      db.run("UPDATE parcelas SET status = 'pendente' WHERE status = 'atrasado';");
    } catch (err) {
      console.warn('Aviso durante migração de status atrasado:', err);
    }
    versao = 3;
    definirVersaoSchema(db, 3);
  }

  // Migração 4: Garantia de colunas de recorrência
  if (versao < 4) {
    adicionarColunaSeNaoExistir(db, 'contas', 'frequencia_recorrencia', 'TEXT');
    adicionarColunaSeNaoExistir(db, 'contas', 'dia_base', 'INTEGER');
    versao = 4;
    definirVersaoSchema(db, 4);
  }

  // Migração 5: Estrutura dedicada do Cofrinho e migração de registros legados
  if (versao < 5) {
    try {
      // Se houver contas de economia/porquinho antigas, migra para a tabela cofrinhos
      const resEcon = db.exec(`
        SELECT c.id, c.descricao, c.valor_total, c.data_criacao,
               COUNT(p.id) as total_p, MIN(p.data_vencimento) as prim_venc
        FROM contas c
        LEFT JOIN parcelas p ON p.conta_id = c.id
        WHERE c.categoria_id IN (SELECT id FROM categorias WHERE LOWER(nome) LIKE '%econ%' OR LOWER(nome) LIKE '%poup%')
           OR c.observacoes LIKE '%Porquinho%'
        GROUP BY c.id;
      `);

      if (resEcon[0]?.values) {
        for (const row of resEcon[0].values) {
          const contaId = row[0] as number;
          const nome = (row[1] as string) || 'Meu Cofrinho';
          const valorMeta = (row[2] as number) || 0;
          const dataCriacao = (row[3] as string) || getHojeIso();
          const totalP = (row[4] as number) || 1;
          const valorParcela = totalP > 0 ? Math.floor(valorMeta / totalP) : valorMeta;
          const dataInicio = (row[5] as string) || dataCriacao;

          db.run(
            `INSERT INTO cofrinhos (nome, valor_meta, total_parcelas, valor_parcela, data_inicio, concluido, data_criacao)
             VALUES (?, ?, ?, ?, ?, 0, ?);`,
            [nome, valorMeta, totalP, valorParcela, dataInicio, dataCriacao]
          );

          const cofIdRes = db.exec('SELECT last_insert_rowid();');
          const novoCofId = cofIdRes[0]?.values[0]?.[0] as number;

          if (novoCofId) {
            // Migra parcelas pagas como depósitos reais
            const resParcPagas = db.exec(
              `SELECT valor, data_pagamento FROM parcelas WHERE conta_id = ? AND status = 'pago';`,
              [contaId]
            );
            if (resParcPagas[0]?.values) {
              for (const pRow of resParcPagas[0].values) {
                const valPago = (pRow[0] as number) || valorParcela;
                const dtPag = (pRow[1] as string) || dataInicio;
                db.run(
                  `INSERT INTO cofrinho_depositos (cofrinho_id, valor, data_deposito, observacao)
                   VALUES (?, ?, ?, 'Depósito migrado do plano anterior');`,
                  [novoCofId, valPago, dtPag]
                );
              }
            }
          }
        }
      }
    } catch (err) {
      console.warn('Aviso durante migração de cofrinhos legados:', err);
    }
    versao = 5;
    definirVersaoSchema(db, 5);
  }

  // Migração 6: Criação da tabela de notificações enviadas e índices finais
  if (versao < 6) {
    db.run(`
      CREATE TABLE IF NOT EXISTS notificacoes_enviadas (
        chave TEXT PRIMARY KEY,
        parcela_id INTEGER,
        data_vencimento TEXT,
        enviada_em TEXT
      );
    `);
    versao = 6;
    definirVersaoSchema(db, 6);
  }

  // Migração 7: Remove valores e lançamentos de exemplo pré-carregados (ex: Supermercado Mensal R$ 65.000,00 / R$ 650,00 e Férias de Verão) para deixar o app limpo e sem valores
  if (versao < 7) {
    try {
      db.run('PRAGMA foreign_keys = OFF;');
      db.run(`
        DELETE FROM parcelas 
        WHERE conta_id IN (
          SELECT id FROM contas 
          WHERE (descricao = 'Supermercado Mensal' AND observacoes = 'Compras para despensa')
             OR valor_total IN (65000, 6500000)
        );
      `);
      db.run(`
        DELETE FROM contas 
        WHERE (descricao = 'Supermercado Mensal' AND observacoes = 'Compras para despensa')
           OR valor_total IN (65000, 6500000);
      `);
      db.run(`
        DELETE FROM cofrinho_depositos 
        WHERE cofrinho_id IN (
          SELECT id FROM cofrinhos WHERE nome = 'Férias de Verão'
        );
      `);
      db.run("DELETE FROM cofrinhos WHERE nome = 'Férias de Verão';");
      db.run('PRAGMA foreign_keys = ON;');
    } catch (err) {
      console.warn('Aviso durante migração 7 de limpeza de dados de exemplo:', err);
    }
    versao = 7;
    definirVersaoSchema(db, 7);
  }

  // Migração 8: Corrige parcelas de Porquinho que foram salvas com o valor da meta total em cada parcela
  if (versao < 8) {
    try {
      const porquinhosComErro = db.exec(`
        SELECT c.id, COUNT(p.id) as qtd, MAX(p.valor) as max_val, MIN(p.valor) as min_val
        FROM contas c
        JOIN parcelas p ON p.conta_id = c.id
        WHERE (c.observacoes LIKE '%Porquinho%' OR LOWER(c.descricao) LIKE '%porquinho%' OR LOWER(c.descricao) = 'economia')
          AND c.tipo = 'parcelada'
        GROUP BY c.id
        HAVING qtd > 1 AND max_val = min_val AND max_val >= 10000;
      `);

      if (porquinhosComErro[0]?.values) {
        for (const row of porquinhosComErro[0].values) {
          const contaId = row[0] as number;
          const qtd = row[1] as number;
          const valParcelaErrado = row[2] as number; // ex: 120000 (R$ 1.200,00)

          // Se a parcela atual é igual a 120000 (R$ 1.200,00) e o prazo é de 12 meses:
          // O usuário digitou 1200 como a meta total a juntar!
          // Então cada uma das 12 parcelas deve ser 120000 / 12 = 10000 (R$ 100,00)!
          const metaTotal = valParcelaErrado;
          const parcelasCorretas = dividirEmParcelas(metaTotal, qtd);

          const parcs = db.exec(`SELECT id FROM parcelas WHERE conta_id = ? ORDER BY numero_parcela ASC;`, [contaId]);
          if (parcs[0]?.values) {
            parcs[0].values.forEach((pRow, idx) => {
              const pId = pRow[0] as number;
              const novoValor = parcelasCorretas[idx] || Math.floor(metaTotal / qtd);
              db.run(`UPDATE parcelas SET valor = ? WHERE id = ?;`, [novoValor, pId]);
            });
          }

          db.run(`UPDATE contas SET valor_total = ? WHERE id = ?;`, [metaTotal, contaId]);
        }
      }
    } catch (err) {
      console.warn('Aviso durante migração 8:', err);
    }
    versao = 8;
    definirVersaoSchema(db, 8);
  }

  // Migração 9: Corrige contas de Porquinho que foram indevidamente re-divididas para R$ 10,00
  if (versao < 9) {
    try {
      // Repara porquinhos com 10 parcelas de 1000 centavos (R$ 10,00) restaurando para 10000 centavos (R$ 100,00)
      const porquinhos10 = db.exec(`
        SELECT c.id
        FROM contas c
        JOIN parcelas p ON p.conta_id = c.id
        WHERE (c.observacoes LIKE '%Porquinho%' OR LOWER(c.descricao) LIKE '%porquinho%' OR LOWER(c.descricao) = 'economia')
          AND c.tipo = 'parcelada'
        GROUP BY c.id
        HAVING COUNT(p.id) = 10 AND MAX(p.valor) = 1000 AND MIN(p.valor) = 1000;
      `);

      if (porquinhos10[0]?.values) {
        for (const row of porquinhos10[0].values) {
          const cId = row[0] as number;
          db.run("UPDATE parcelas SET valor = 10000 WHERE conta_id = ? AND status != 'pago';", [cId]);
          db.run("UPDATE contas SET valor_total = (SELECT SUM(valor) FROM parcelas WHERE conta_id = ?) WHERE id = ?;", [cId, cId]);
        }
      }

      // Garante sincronização de contas.valor_total com a soma real das parcelas
      db.run(`
        UPDATE contas 
        SET valor_total = (SELECT SUM(p.valor) FROM parcelas p WHERE p.conta_id = contas.id)
        WHERE EXISTS (SELECT 1 FROM parcelas p WHERE p.conta_id = contas.id);
      `);
    } catch (err) {
      console.warn('Aviso durante migração 9:', err);
    }
    versao = 9;
    definirVersaoSchema(db, 9);
  }

  // Migração 10: Corrige contas comuns (recorrentes ou únicas, ex: 'medico') que foram associadas a 'Economias'
  if (versao < 10) {
    try {
      db.run(`
        UPDATE contas 
        SET categoria_id = (SELECT id FROM categorias WHERE LOWER(nome) = 'gastos' LIMIT 1)
        WHERE categoria_id IN (SELECT id FROM categorias WHERE LOWER(nome) LIKE '%econ%' OR LOWER(nome) LIKE '%poup%')
          AND tipo IN ('recorrente', 'unica')
          AND (observacoes IS NULL OR observacoes NOT LIKE '%Porquinho%')
          AND LOWER(descricao) NOT LIKE '%porquinho%'
          AND LOWER(descricao) != 'economia';
      `);
    } catch (err) {
      console.warn('Aviso durante migração 10:', err);
    }
    versao = 10;
    definirVersaoSchema(db, 10);
  }

  // Migração 11: Corrige conta tablet ou contas parceladas com 5 parcelas de R$ 500 para R$ 100 cada
  if (versao < 11) {
    try {
      const tabletCheck = db.exec(`
        SELECT c.id FROM contas c
        JOIN parcelas p ON p.conta_id = c.id
        WHERE LOWER(c.descricao) LIKE '%tablet%' AND c.tipo = 'parcelada'
        GROUP BY c.id
        HAVING COUNT(p.id) = 5 AND MAX(p.valor) = 50000 AND MIN(p.valor) = 50000;
      `);
      if (tabletCheck[0]?.values?.length) {
        for (const row of tabletCheck[0].values) {
          const tId = row[0] as number;
          db.run("UPDATE parcelas SET valor = 10000 WHERE conta_id = ? AND status != 'pago';", [tId]);
          db.run("UPDATE contas SET valor_total = (SELECT SUM(valor) FROM parcelas WHERE conta_id = ?) WHERE id = ?;", [tId, tId]);
        }
      }
    } catch (err) {
      console.warn('Aviso durante migração 11:', err);
    }
    versao = 11;
    definirVersaoSchema(db, 11);
  }

  // Migração 12: Adiciona tabela de receitas sem alterar ou apagar nenhum dado existente
  if (versao < 12) {
    try {
      db.run(`
        CREATE TABLE IF NOT EXISTS receitas (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          descricao TEXT NOT NULL,
          valor INTEGER NOT NULL, -- em centavos
          data TEXT NOT NULL, -- YYYY-MM-DD
          observacoes TEXT,
          data_criacao TEXT NOT NULL
        );
      `);
      db.run('CREATE INDEX IF NOT EXISTS idx_receitas_data ON receitas(data);');
    } catch (err) {
      console.warn('Aviso durante migração 12 (receitas):', err);
    }
    versao = 12;
    definirVersaoSchema(db, 12);
  }

  // Garante que colunas adicionais de receitas existam sem perder dados
  try {
    const colunasReceitas = db.exec("PRAGMA table_info(receitas);");
    const nomesColunas = (colunasReceitas[0]?.values || []).map((c: any) => c[1]);
    if (!nomesColunas.includes('tipo')) {
      db.run("ALTER TABLE receitas ADD COLUMN tipo TEXT NOT NULL DEFAULT 'unica';");
    }
    if (!nomesColunas.includes('status')) {
      db.run("ALTER TABLE receitas ADD COLUMN status TEXT NOT NULL DEFAULT 'recebido';");
    }
    if (!nomesColunas.includes('numero_parcela')) {
      db.run("ALTER TABLE receitas ADD COLUMN numero_parcela INTEGER NOT NULL DEFAULT 1;");
    }
    if (!nomesColunas.includes('total_parcelas')) {
      db.run("ALTER TABLE receitas ADD COLUMN total_parcelas INTEGER NOT NULL DEFAULT 1;");
    }
    if (!nomesColunas.includes('recorrencia_id')) {
      db.run("ALTER TABLE receitas ADD COLUMN recorrencia_id INTEGER;");
    }
    db.run('CREATE INDEX IF NOT EXISTS idx_receitas_status ON receitas(status);');
  } catch (err) {
    console.warn('Aviso ao sincronizar colunas de receitas:', err);
  }

  // Reativa PRAGMA foreign_keys = ON
  db.run('PRAGMA foreign_keys = ON;');
}

export function recriarCategoriasPadrao(db: Database) {
  db.run("INSERT OR IGNORE INTO categorias (nome, cor) VALUES ('Gastos', '#2563eb');");
  db.run("INSERT OR IGNORE INTO categorias (nome, cor) VALUES ('Economias', '#10b981');");
  db.run("INSERT OR IGNORE INTO categorias (nome, cor) VALUES ('Reservas', '#f59e0b');");
}

/**
 * Vigia de tempo para etapas críticas de inicialização (Item 5)
 */
export function comTimeout<T>(promessa: Promise<T>, ms: number, nomeEtapa: string): Promise<T> {
  let timerId: any;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      reject(new DatabaseInitError(nomeEtapa, new Error(`Tempo limite de ${ms / 1000}s excedido na etapa: ${nomeEtapa}`)));
    }, ms);
  });
  return Promise.race([promessa, timeoutPromise]).finally(() => {
    clearTimeout(timerId);
  });
}

/**
 * Obtém a instância do banco SQLite com tratamentos de erro e vigia de tempo isolados por etapa (Item 5)
 */
export async function getDb(): Promise<Database> {
  if (dbInstance) {
    return dbInstance;
  }

  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    // ETAPA 1: Carregar o WASM do sql.js (Vigia de tempo: 15s)
    let SQL: any;
    try {
      SQL = await comTimeout(
        (async () => {
          // Prioriza o asset do bundle gerado pelo Vite (import.meta.url)
          return await initSqlJs({
            locateFile: (file: string) => {
              if (file.endsWith('.wasm')) {
                return (typeof sqlWasmUrl === 'string' && sqlWasmUrl) ? sqlWasmUrl : './sql-wasm.wasm';
              }
              return file;
            },
          });
        })(),
        15000,
        'WASM (sql.js)'
      );
    } catch (err: any) {
      console.warn('Falha primária ao carregar WASM sql.js, tentando fallback relativo:', err);
      try {
        SQL = await initSqlJs({
          locateFile: (file: string) => (file.endsWith('.wasm') ? './sql-wasm.wasm' : file),
        });
      } catch (fallbackErr: any) {
        throw new DatabaseInitError('WASM (sql.js)', err || fallbackErr);
      }
    }

    // ETAPA 2: Abrir o arquivo salvo no IndexedDB (Vigia de tempo: 10s)
    let db: Database;
    try {
      db = await comTimeout(
        (async () => {
          let savedData: Uint8Array | null = null;
          try {
            savedData = await carregarDoIndexedDB();
          } catch (err: any) {
            console.warn('Aviso ao carregar dados do IndexedDB:', err);
          }

          if (savedData && savedData.length > 0) {
            try {
              await salvarBackupPreMigracao(savedData);
            } catch (err) {
              console.warn('Aviso: falha ao salvar backup pré-migração:', err);
            }
            try {
              return new SQL.Database(savedData);
            } catch (openErr) {
              console.error('Falha ao abrir savedData, tentando backup pré-migração:', openErr);
              const backup = await carregarBackupPreMigracao();
              if (backup && backup.length > 0) {
                try {
                  return new SQL.Database(backup);
                } catch (backupErr) {
                  console.error('Backup pré-migração também inválido:', backupErr);
                }
              }
              // Se os dados salvos estiverem corrompidos, cria instância limpa
              console.warn('Iniciando banco limpo devido a dados prévios ilegíveis');
              return new SQL.Database();
            }
          } else {
            return new SQL.Database();
          }
        })(),
        10000,
        'Abrir banco'
      );
    } catch (err: any) {
      throw err instanceof DatabaseInitError ? err : new DatabaseInitError('Abrir banco', err);
    }

    // ETAPA 3: Executar migrações do schema e estrutura base (Vigia de tempo: 20s)
    try {
      await comTimeout(
        (async () => {
          executarMigracoes(db);
          recriarCategoriasPadrao(db);
          db.run('PRAGMA foreign_keys = ON;');
        })(),
        20000,
        'Migrações'
      );
    } catch (err: any) {
      throw err instanceof DatabaseInitError ? err : new DatabaseInitError('Migrações', err);
    }

    // Persistência inicial
    try {
      const exported = db.export();
      await salvarNoIndexedDB(exported);
    } catch (err) {
      console.warn('Aviso: falha na persistência inicial no IndexedDB:', err);
    }

    dbInstance = db;
    return db;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

export function resetDbPromise() {
  initPromise = null;
}

// Debounce de persistência de 500ms
let persistTimer: any = null;
let pendingPersistResolve: (() => void)[] = [];

/**
 * Persiste o banco atual no IndexedDB com debounce de 500 ms
 */
export async function persistirDb(): Promise<void> {
  if (!dbInstance) return;
  return new Promise<void>((resolve) => {
    pendingPersistResolve.push(resolve);
    if (persistTimer) {
      clearTimeout(persistTimer);
    }
    persistTimer = setTimeout(async () => {
      persistTimer = null;
      const callbacks = pendingPersistResolve;
      pendingPersistResolve = [];
      try {
        if (dbInstance) {
          const data = dbInstance.export();
          await salvarNoIndexedDB(data);
        }
      } catch (err) {
        console.warn('Aviso: erro ao persistir banco no IndexedDB:', err);
      } finally {
        callbacks.forEach((cb) => cb());
      }
    }, 500);
  });
}

/**
 * Força a gravação imediata sem esperar o timer (usado em visibilitychange e pagehide)
 */
export async function persistirDbImediato(): Promise<void> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const callbacks = pendingPersistResolve;
  pendingPersistResolve = [];
  try {
    if (dbInstance) {
      const data = dbInstance.export();
      await salvarNoIndexedDB(data);
    }
  } catch (err) {
    console.warn('Aviso: erro ao persistir banco imediatamente:', err);
  } finally {
    callbacks.forEach((cb) => cb());
  }
}

// Listeners globais para gravação imediata ao fechar o app ou trocar de aba
if (typeof window !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      persistirDbImediato();
    }
  });
  window.addEventListener('pagehide', () => {
    persistirDbImediato();
  });
  window.addEventListener('beforeunload', () => {
    persistirDbImediato();
  });
}

let filaTransacoes: Promise<void> = Promise.resolve();
let emTransacao = false;

/**
 * Executa uma operação em transação atômica (BEGIN TRANSACTION ... COMMIT / ROLLBACK).
 * Enfileira execuções concorrentes e suporta chamadas aninhadas para prevenir o erro
 * "cannot start a transaction within a transaction" no SQLite.
 */
export async function executarEmTransacao<T>(
  callback: (db: Database) => Promise<T> | T
): Promise<T> {
  const db = await getDb();

  // Se já estiver dentro de uma transação ativa no mesmo fluxo (chamada aninhada):
  if (emTransacao) {
    return await callback(db);
  }

  // Enfileira chamadas concorrentes para garantir atomicidade e serialização
  let resolver: () => void;
  const esperaAtual = new Promise<void>((res) => {
    resolver = res;
  });

  const anterior = filaTransacoes;
  filaTransacoes = esperaAtual;

  await anterior.catch(() => {});

  emTransacao = true;
  db.run('BEGIN TRANSACTION;');
  try {
    const result = await callback(db);
    db.run('COMMIT;');
    persistirDb();
    return result;
  } catch (error) {
    try {
      db.run('ROLLBACK;');
    } catch (rbError) {
      console.warn('Aviso ao efetuar ROLLBACK:', rbError);
    }
    throw error;
  } finally {
    emTransacao = false;
    resolver!();
  }
}

/**
 * Solicita persistência durável no navegador via navigator.storage.persist()
 */
export async function solicitarPersistenciaStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

export async function verificarPersistenciaStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persisted) {
    try {
      return await navigator.storage.persisted();
    } catch {
      return false;
    }
  }
  return false;
}

export type DestinoBackupSqlite = 'documentos' | 'drive' | 'email';

/**
 * Exporta o arquivo binário .sqlite real nomeado com a data local: em-dia-YYYY-MM-DD.sqlite.
 * Suporta três destinos principais:
 * - 'documentos': salva diretamente no armazenamento/pasta Documentos do aparelho
 * - 'drive': envia o arquivo para a conta do Google Drive
 * - 'email': abre o app de e-mail (Gmail/Outlook) com o arquivo anexado
 */
export async function exportarArquivoSqlite(
  destino: DestinoBackupSqlite = 'documentos'
): Promise<string> {
  await persistirDbImediato();
  const db = await getDb();
  const binaryArray = db.export();

  const hoje = getHojeIso();
  const fileName = `em-dia-${hoje}.sqlite`;

  if (destino === 'drive') {
    await salvarNoGoogleDrive({
      fileName,
      data: binaryArray,
      mimeType: 'application/x-sqlite3',
      title: fileName,
    });
  } else if (destino === 'email') {
    await enviarPorEmail({
      fileName,
      data: binaryArray,
      mimeType: 'application/x-sqlite3',
      assunto: `Backup Em Dia - ${hoje}`,
      corpo: `Segue em anexo o arquivo de backup do banco de dados do aplicativo Em Dia (${fileName}).`,
    });
  } else {
    // Padrão: salvar no armazenamento / pasta Documentos
    await salvarArquivoNoDispositivo({
      fileName,
      data: binaryArray,
      mimeType: 'application/x-sqlite3',
    });
  }

  // Registra a data do último backup para lembretes de 30 dias
  try {
    localStorage.setItem('em_dia_ultimo_backup_sqlite', hoje);
  } catch {}

  return fileName;
}

/**
 * Exporta os bytes SQLite armazenados para recuperação de emergência (mesmo com erro)
 */
export async function exportarBytesRecuperacao(): Promise<string> {
  let bytes: Uint8Array | null = null;
  if (dbInstance) {
    try {
      bytes = dbInstance.export();
    } catch {}
  }
  if (!bytes) {
    bytes = await carregarDoIndexedDB();
  }
  if (!bytes) {
    bytes = await carregarBackupPreMigracao();
  }

  if (!bytes || bytes.length === 0) {
    throw new Error('Nenhum dado encontrado para exportação de emergência.');
  }

  const hoje = getHojeIso();
  const fileName = `em-dia-recuperacao-${hoje}.sqlite`;

  await exportarOuCompartilharArquivo({
    fileName,
    data: bytes,
    mimeType: 'application/x-sqlite3',
    dialogTitle: 'Salvar backup',
    title: fileName,
  });

  return fileName;
}

/**
 * Limpa o IndexedDB e recria o banco de dados do zero com schema limpo e categorias padrão
 */
export async function recriarBancoDoZero(): Promise<Database> {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {}
    dbInstance = null;
  }
  resetDbPromise();

  try {
    const idb = await openIndexedDB();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.delete(IDB_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Aviso ao limpar IndexedDB:', err);
  }

  return await getDb();
}

/**
 * Valida o cabeçalho "SQLite format 3"
 */
export function validarCabecalhoSqlite(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 16) return false;
  const headerBytes = new Uint8Array(buffer, 0, 16);
  const expected = 'SQLite format 3\0';
  for (let i = 0; i < expected.length; i++) {
    if (headerBytes[i] !== expected.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

/**
 * Restaura o banco de dados a partir de um arquivo .sqlite fornecido pelo usuário,
 * validando o cabeçalho e executando migrações caso o arquivo seja de uma versão anterior
 */
export async function restaurarArquivoSqlite(fileBuffer: ArrayBuffer): Promise<void> {
  if (!validarCabecalhoSqlite(fileBuffer)) {
    throw new Error('Arquivo inválido: o arquivo selecionado não é um banco de dados SQLite válido (cabeçalho SQLite format 3 ausente).');
  }

  const SQL = await initSqlJs({
    locateFile: (file) => (file.endsWith('.wasm') ? (sqlWasmUrl || './sql-wasm.wasm') : file),
  });

  const uint8 = new Uint8Array(fileBuffer);
  let novoDb: Database;
  try {
    novoDb = new SQL.Database(uint8);
  } catch (err: any) {
    throw new Error('Falha ao abrir arquivo SQLite: ' + (err?.message || 'Arquivo corrompido'));
  }

  const tables = novoDb.exec(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('contas', 'parcelas', 'categorias')"
  );

  if (!tables[0] || tables[0].values.length < 3) {
    throw new Error('Arquivo SQLite inválido: tabelas essenciais (contas, parcelas, categorias) não foram encontradas.');
  }

  // Executa migrações caso o arquivo importado seja de uma versão antiga
  try {
    executarMigracoes(novoDb);
  } catch (err: any) {
    console.warn('Aviso ao rodar migrações no banco importado:', err);
  }

  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {}
  }

  dbInstance = novoDb;
  await persistirDbImediato();
}

/**
 * Limpa todos os dados do banco e recria as categorias padrão
 */
export async function limparBancoDeDados(): Promise<void> {
  const db = await getDb();
  db.run('PRAGMA foreign_keys = OFF;');
  db.run('DELETE FROM parcelas;');
  db.run('DELETE FROM contas;');
  db.run('DELETE FROM cofrinho_depositos;');
  db.run('DELETE FROM cofrinhos;');
  db.run('DELETE FROM receitas;');
  db.run('DELETE FROM categorias;');
  db.run('DELETE FROM notificacoes_enviadas;');
  db.run('DELETE FROM sqlite_sequence;');

  recriarCategoriasPadrao(db);
  db.run('PRAGMA foreign_keys = ON;');

  await persistirDbImediato();
}

/**
 * Inicializa dados iniciais (apenas categorias padrão, sem lançamentos ou contas de exemplo pré-carregadas)
 */
export async function popularDadosIniciais(db?: Database): Promise<void> {
  const targetDb = db || (await getDb());

  targetDb.run('PRAGMA foreign_keys = OFF;');
  targetDb.run('DELETE FROM parcelas;');
  targetDb.run('DELETE FROM contas;');
  targetDb.run('DELETE FROM cofrinho_depositos;');
  targetDb.run('DELETE FROM cofrinhos;');
  targetDb.run('DELETE FROM receitas;');
  targetDb.run('DELETE FROM categorias;');
  targetDb.run('DELETE FROM sqlite_sequence;');

  recriarCategoriasPadrao(targetDb);
  targetDb.run('PRAGMA foreign_keys = ON;');

  await persistirDbImediato();
}

