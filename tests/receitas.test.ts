import { describe, it, expect } from 'vitest';
import initSqlJs from 'sql.js';
import fs from 'fs';
import path from 'path';
import {
  criarSchema,
  executarMigracoes,
  obterVersaoSchema,
  definirVersaoSchema,
  SCHEMA_VERSAO_ATUAL,
} from '../src/db/sqlite';
import { parseMoedaParaCentavos } from '../src/utils/finance';

async function criarDbSqlJs() {
  const wasmPath = path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
  const buf = fs.readFileSync(wasmPath);
  const wasmBinary = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const SQL = await initSqlJs({ wasmBinary });
  return new SQL.Database();
}

describe('Receitas e migração segura do SQLite (v11 -> v12)', () => {
  it('mantém contas, parcelas e categorias antigas intactas ao migrar para v12', async () => {
    const db = await criarDbSqlJs();

    // Simula banco antigo na versão 11 sem a tabela receitas
    db.run(`
      CREATE TABLE meta (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
      CREATE TABLE categorias (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL UNIQUE, cor TEXT NOT NULL);
      CREATE TABLE contas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        descricao TEXT NOT NULL,
        categoria_id INTEGER NOT NULL,
        valor_total INTEGER NOT NULL,
        tipo TEXT NOT NULL CHECK(tipo IN ('unica', 'recorrente', 'parcelada')),
        forma_pagamento TEXT NOT NULL DEFAULT 'Geral',
        observacoes TEXT,
        data_criacao TEXT NOT NULL,
        frequencia_recorrencia TEXT,
        dia_base INTEGER,
        FOREIGN KEY (categoria_id) REFERENCES categorias(id) ON DELETE RESTRICT
      );
      CREATE TABLE parcelas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conta_id INTEGER NOT NULL,
        numero_parcela INTEGER NOT NULL,
        total_parcelas INTEGER NOT NULL,
        valor INTEGER NOT NULL,
        data_vencimento TEXT NOT NULL,
        data_pagamento TEXT,
        status TEXT NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente', 'pago')),
        valor_pago INTEGER,
        FOREIGN KEY (conta_id) REFERENCES contas(id) ON DELETE CASCADE
      );
    `);
    db.run("INSERT INTO categorias (id, nome, cor) VALUES (1, 'Gastos', '#2563eb');");
    db.run(
      "INSERT INTO contas (id, descricao, categoria_id, valor_total, tipo, forma_pagamento, data_criacao) VALUES (1, 'Energia Elétrica', 1, 25000, 'unica', 'Pix', '2026-12-01');"
    );
    db.run(
      "INSERT INTO parcelas (id, conta_id, numero_parcela, total_parcelas, valor, data_vencimento, status) VALUES (1, 1, 1, 1, 25000, '2026-12-15', 'pendente');"
    );
    definirVersaoSchema(db, 11);

    // Executa migração
    executarMigracoes(db);

    expect(SCHEMA_VERSAO_ATUAL).toBe(12);
    expect(obterVersaoSchema(db)).toBe(12);

    // Confirma que dados antigos foram preservados sem nenhuma perda
    const contaRes = db.exec('SELECT descricao, valor_total FROM contas WHERE id = 1;');
    expect(contaRes[0].values).toEqual([['Energia Elétrica', 25000]]);

    const parcelaRes = db.exec('SELECT valor, data_vencimento, status FROM parcelas WHERE id = 1;');
    expect(parcelaRes[0].values).toEqual([[25000, '2026-12-15', 'pendente']]);

    // Confirma que tabela receitas existe e está pronta para uso
    const recTable = db.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='receitas';"
    );
    expect(recTable[0]?.values).toEqual([['receitas']]);

    db.close();
  });

  it('cadastra receita, atualiza resumo do mês (entrou/saiu/sobrou ou faltou) e compara com despesa', async () => {
    const db = await criarDbSqlJs();
    criarSchema(db);
    db.run("INSERT INTO categorias (id, nome, cor) VALUES (1, 'Gastos', '#2563eb');");

    // Despesa do mês 2026-12: R$ 1.800,00
    db.run(
      "INSERT INTO contas (id, descricao, categoria_id, valor_total, tipo, forma_pagamento, data_criacao) VALUES (1, 'Aluguel', 1, 180000, 'unica', 'Pix', '2026-12-01');"
    );
    db.run(
      "INSERT INTO parcelas (conta_id, numero_parcela, total_parcelas, valor, data_vencimento, status) VALUES (1, 1, 1, 180000, '2026-12-10', 'pendente');"
    );

    // Receitas do mês 2026-12: Salário R$ 3.000,00 + Extra R$ 500,50
    db.run(
      'INSERT INTO receitas (descricao, valor, data, observacoes, data_criacao) VALUES (?, ?, ?, ?, ?);',
      ['Salário', parseMoedaParaCentavos('3.000,00'), '2026-12-05', 'Mensal', '2026-12-05']
    );
    db.run(
      'INSERT INTO receitas (descricao, valor, data, observacoes, data_criacao) VALUES (?, ?, ?, ?, ?);',
      ['Serviço extra', parseMoedaParaCentavos('500,50'), '2026-12-20', null, '2026-12-20']
    );

    const calcResumo = (mes: string) => {
      const rRec = db.exec(
        "SELECT COALESCE(SUM(valor), 0) FROM receitas WHERE strftime('%Y-%m', data) = ?;",
        [mes]
      );
      const rDesp = db.exec(
        "SELECT COALESCE(SUM(valor), 0) FROM parcelas WHERE strftime('%Y-%m', data_vencimento) = ?;",
        [mes]
      );
      const entrou = Number(rRec[0].values[0][0]);
      const saiu = Number(rDesp[0].values[0][0]);
      return { entrou, saiu, saldo: entrou - saiu };
    };

    const dez = calcResumo('2026-12');
    expect(dez).toEqual({
      entrou: 350050,
      saiu: 180000,
      saldo: 170050, // sobrou R$ 1.700,50 (verde)
    });

    // Adiciona despesa maior em 2026-11 para validar cenário de falta (vermelho)
    db.run(
      "INSERT INTO contas (id, descricao, categoria_id, valor_total, tipo, forma_pagamento, data_criacao) VALUES (2, 'Conserto', 1, 200000, 'unica', 'Cartão', '2026-11-01');"
    );
    db.run(
      "INSERT INTO parcelas (conta_id, numero_parcela, total_parcelas, valor, data_vencimento, status) VALUES (2, 1, 1, 200000, '2026-11-15', 'pago');"
    );
    db.run(
      'INSERT INTO receitas (descricao, valor, data, data_criacao) VALUES (?, ?, ?, ?);',
      ['Bico', 120000, '2026-11-10', '2026-11-10']
    );

    const nov = calcResumo('2026-11');
    expect(nov).toEqual({
      entrou: 120000,
      saiu: 200000,
      saldo: -80000, // faltou R$ 800,00 (vermelho)
    });

    db.close();
  });

  it('mantém créditos discretos da 3facil com endereço oficial https://www.3facil.com nos Ajustes', () => {
    const conteudo = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ConfiguracoesView.tsx'),
      'utf-8'
    );
    expect(conteudo).toContain('https://www.3facil.com');
    expect(conteudo).toContain('3facil.com');
    expect(conteudo).toContain('Desenvolvido pela 3facil');
    expect(conteudo).toContain('./3facil-logo.webp');
    expect(conteudo).toContain('object-contain');
    expect(conteudo).toContain('w-16 h-16');
    expect(conteudo).toContain('scale-[1.85]');
    expect(conteudo).toContain('bg-white');
    expect(conteudo).toContain('dark:text-slate-100');
    expect(conteudo).toContain('dark:text-slate-300');
    expect(conteudo).toContain('CardSenhaAcesso');
    const logoPath = path.resolve(process.cwd(), 'public/3facil-logo.webp');
    expect(fs.existsSync(logoPath)).toBe(true);
    expect(fs.statSync(logoPath).size).toBeGreaterThan(0);
  });

  it('remove o resumo Entrou, Saiu e Sobrou da tela inicial mantendo o botão Nova Receita', () => {
    const lista = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ListaMinhasDespesas.tsx'),
      'utf-8'
    );
    expect(lista).not.toContain('Entrou');
    expect(lista).not.toContain('Sobrou');
    expect(lista).not.toContain('Faltou');
    expect(lista).not.toContain('totalReceitasMes');
    expect(lista).toContain('Nova Receita');
  });

  it('exibe o resumo Entrou, Saiu e Sobrou na parte mais baixa da tela de Gráficos, depois dos gráficos', () => {
    const graficos = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/GraficosSimplesView.tsx'),
      'utf-8'
    );
    const posGrafico = graficos.indexOf('<GraficoBarras');
    const posResumo = graficos.indexOf('data-testid="resumo-entrou-saiu-sobrou"');
    const posEntrou = graficos.indexOf('Entrou');
    const posSobrou = graficos.indexOf("sobrou ? 'Sobrou' : 'Faltou'");

    expect(posGrafico).toBeGreaterThan(-1);
    expect(posResumo).toBeGreaterThan(posGrafico);
    expect(posEntrou).toBeGreaterThan(posResumo);
    expect(posSobrou).toBeGreaterThan(posResumo);
    expect(graficos).toContain('totalReceitasMes');
    expect(graficos).toContain('totalGastosMes');
    expect(graficos).toContain('saldoMes');
    expect(graficos).toContain('text-emerald-600');
    expect(graficos).toContain('text-rose-600');
  });
});
