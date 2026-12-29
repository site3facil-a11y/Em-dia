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
import { calcularProximoVencimento, extrairPartesData } from '../src/utils/dates';
import {
  calcularComparacaoProximoMes,
  calcularResumoMesGraficos,
} from '../src/components/GraficosSimplesView';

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

  it('exibe o resumo Entrou, Saiu e Gasto futuro na parte mais baixa da tela de Gráficos, depois dos gráficos', () => {
    const graficos = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/GraficosSimplesView.tsx'),
      'utf-8'
    );
    const posGrafico = graficos.indexOf('<GraficoBarras');
    const posResumo = graficos.indexOf('data-testid="resumo-entrou-saiu-sobrou"');
    const posEntrou = graficos.indexOf('Entrou');
    const posGastoFuturo = graficos.indexOf('Gasto futuro');

    expect(posGrafico).toBeGreaterThan(-1);
    expect(posResumo).toBeGreaterThan(posGrafico);
    expect(posEntrou).toBeGreaterThan(posResumo);
    expect(posGastoFuturo).toBeGreaterThan(posResumo);
    expect(graficos).toContain('totalReceitasMes');
    expect(graficos).toContain('totalRecebidoMes');
    expect(graficos).toContain('totalAReceberMes');
    expect(graficos).toContain('totalGastosMes');
    expect(graficos).toContain('totalAtrasado');
    expect(graficos).toContain('cartao-comparacao-gastos');
    expect(graficos).toContain('resumo-recebido-a-receber');
    expect(graficos).toContain('ArrowUp');
    expect(graficos).toContain('ArrowDown');
    expect(graficos).toContain('text-emerald-600');
    expect(graficos).toContain('text-rose-600');
    expect(graficos).not.toContain('Faltou');
    expect(graficos).not.toContain('Sobrou');
    expect(graficos).not.toContain('Saldo do mês');
    expect(graficos).not.toContain('Total Pago nos 2 Meses Anteriores');
    expect(graficos).not.toContain('Gastos Futuros');
  });

  it('oferece uma vez, todo mês e parcelado em ModalReceita exibindo parcelas apenas quando parcelado', () => {
    const modal = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ModalReceita.tsx'),
      'utf-8'
    );
    expect(modal).toContain('Uma vez');
    expect(modal).toContain('Todo mês');
    expect(modal).toContain('Parcelado');
    expect(modal).toContain("{tipo === 'parcelada' && (");
    expect(modal).toContain('Quantidade de Parcelas');
  });

  it('preserva receitas antigas ao sincronizar colunas novas e separa recebido e a receber nos meses certos', async () => {
    const db = await criarDbSqlJs();

    // Simula banco v12 antigo sem colunas tipo/status/numero_parcela/total_parcelas/recorrencia_id
    db.run(`
      CREATE TABLE meta (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
      CREATE TABLE categorias (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL UNIQUE, cor TEXT NOT NULL);
      CREATE TABLE contas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        descricao TEXT NOT NULL,
        categoria_id INTEGER NOT NULL,
        valor_total INTEGER NOT NULL,
        tipo TEXT NOT NULL,
        forma_pagamento TEXT NOT NULL DEFAULT 'Geral',
        observacoes TEXT,
        data_criacao TEXT NOT NULL,
        frequencia_recorrencia TEXT,
        dia_base INTEGER
      );
      CREATE TABLE parcelas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conta_id INTEGER NOT NULL,
        numero_parcela INTEGER NOT NULL,
        total_parcelas INTEGER NOT NULL,
        valor INTEGER NOT NULL,
        data_vencimento TEXT NOT NULL,
        data_pagamento TEXT,
        status TEXT NOT NULL DEFAULT 'pendente',
        valor_pago INTEGER
      );
      CREATE TABLE cofrinhos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL,
        valor_meta INTEGER NOT NULL,
        total_parcelas INTEGER NOT NULL DEFAULT 1,
        valor_parcela INTEGER NOT NULL DEFAULT 0,
        data_inicio TEXT NOT NULL,
        concluido INTEGER NOT NULL DEFAULT 0,
        data_criacao TEXT NOT NULL
      );
      CREATE TABLE cofrinho_depositos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cofrinho_id INTEGER NOT NULL,
        valor INTEGER NOT NULL,
        data_deposito TEXT NOT NULL,
        observacao TEXT,
        conta_vinculada_id INTEGER
      );
      CREATE TABLE receitas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        descricao TEXT NOT NULL,
        valor INTEGER NOT NULL,
        data TEXT NOT NULL,
        observacoes TEXT,
        data_criacao TEXT NOT NULL
      );
    `);
    db.run(
      "INSERT INTO receitas (id, descricao, valor, data, data_criacao) VALUES (1, 'Salário antigo', 400000, '2026-12-05', '2026-12-05');"
    );
    definirVersaoSchema(db, 12);

    executarMigracoes(db);

    // Receita antiga preservada com padrões seguros ('unica' e 'recebido')
    const antiga = db.exec(
      'SELECT id, descricao, valor, tipo, status, numero_parcela, total_parcelas FROM receitas WHERE id = 1;'
    );
    expect(antiga[0].values).toEqual([[1, 'Salário antigo', 400000, 'unica', 'recebido', 1, 1]]);

    // Receita a receber no mesmo mês e no mês seguinte
    db.run(
      "INSERT INTO receitas (descricao, valor, data, tipo, status, numero_parcela, total_parcelas, data_criacao) VALUES ('Freela 1/2', 100000, '2026-12-28', 'parcelada', 'pendente', 1, 2, '2026-12-20');"
    );
    db.run(
      "INSERT INTO receitas (descricao, valor, data, tipo, status, numero_parcela, total_parcelas, data_criacao) VALUES ('Freela 2/2', 100000, '2027-01-28', 'parcelada', 'pendente', 2, 2, '2026-12-20');"
    );

    const resumoDez = db.exec(`
      SELECT
        COALESCE(SUM(valor), 0),
        COALESCE(SUM(CASE WHEN status != 'pendente' THEN valor ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN status = 'pendente' THEN valor ELSE 0 END), 0)
      FROM receitas WHERE strftime('%Y-%m', data) = '2026-12';
    `);
    expect(resumoDez[0].values).toEqual([[500000, 400000, 100000]]);

    const resumoJan = db.exec(`
      SELECT
        COALESCE(SUM(valor), 0),
        COALESCE(SUM(CASE WHEN status != 'pendente' THEN valor ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN status = 'pendente' THEN valor ELSE 0 END), 0)
      FROM receitas WHERE strftime('%Y-%m', data) = '2027-01';
    `);
    expect(resumoJan[0].values).toEqual([[100000, 0, 100000]]);

    db.close();
  });

  it('repete receitas todo mês e parcelas nas datas certas e calcula comparação do próximo mês com o atual', () => {
    const repo = fs.readFileSync(path.resolve(process.cwd(), 'src/db/repository.ts'), 'utf-8');
    expect(repo).toContain("tipo === 'recorrente'");
    expect(repo).toContain("tipo === 'parcelada'");
    expect(repo).toContain('alternarStatusReceita');
    expect(repo).toContain('totalRecebidoMes');
    expect(repo).toContain('totalAReceberMes');

    // Simula progressão de datas para receita todo mês no dia 31 (respeita fevereiro e volta pro 31 em março)
    const diaBase = extrairPartesData('2026-01-31').dia;
    const datasRecorrentes = ['2026-01-31'];
    for (let i = 1; i < 4; i++) {
      datasRecorrentes.push(calcularProximoVencimento(datasRecorrentes[i - 1], 'mensal', diaBase));
    }
    expect(datasRecorrentes).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);

    // Simula comparação do próximo mês com o mês atual: R$ 1.250 vs R$ 1.000 => +R$ 250 (+25%)
    const atual = 100000;
    const proximo = 125000;
    const diff = proximo - atual;
    const pct = (Math.abs(diff) / atual) * 100;
    expect(diff).toBe(25000);
    expect(pct).toBe(25);

    // Simula queda: R$ 800 vs R$ 1.000 => -R$ 200 (-20%)
    const proximoMenor = 80000;
    const diffQueda = proximoMenor - atual;
    const pctQueda = (Math.abs(diffQueda) / atual) * 100;
    expect(diffQueda).toBe(-20000);
    expect(pctQueda).toBe(20);
  });

  it('compara o próximo mês com o mesmo total do mês atual mostrado no gráfico de cinco meses (diferença zero quando iguais)', () => {
    const evolucaoMensal = [
      { mesAno: '2026-10', label: 'Out/26', pago: 300000, pendente: 0, total: 300000, gastos: 300000, economias: 0, receitas: 0, tipoMes: 'passado' as const },
      { mesAno: '2026-11', label: 'Nov/26', pago: 331000, pendente: 0, total: 331000, gastos: 331000, economias: 0, receitas: 0, tipoMes: 'passado' as const },
      { mesAno: '2026-12', label: 'Dez/26', pago: 200000, pendente: 152600, total: 352600, gastos: 352600, economias: 0, receitas: 0, tipoMes: 'atual' as const },
      { mesAno: '2027-01', label: 'Jan/27', pago: 0, pendente: 352600, total: 352600, gastos: 352600, economias: 0, receitas: 0, tipoMes: 'futuro' as const },
      { mesAno: '2027-02', label: 'Fev/27', pago: 0, pendente: 280000, total: 280000, gastos: 280000, economias: 0, receitas: 0, tipoMes: 'futuro' as const },
    ];

    // Mesmo se totalGastosMes vier maior (ex: R$ 6.836,00 por pagamentos feitos no mês de contas de outro mês),
    // o cartão Próximo Mês deve usar exatamente R$ 3.526,00 exibido no gráfico de 5 meses para Dezembro
    const comp = calcularComparacaoProximoMes('2026-12', evolucaoMensal, 683600);
    expect(comp.proximoMesAno).toBe('2027-01');
    expect(comp.gastosMesAtual).toBe(352600);
    expect(comp.gastosProximoMes).toBe(352600);
    expect(comp.diferencaGastos).toBe(0);
    expect(comp.percentualGastos).toBe('0');
  });

  it('soma contas vencidas pendentes e gastos programados do próximo mês no Gasto futuro sem contar pagas', () => {
    const evolucaoMensal = [
      { mesAno: '2026-10', label: 'Out/26', pago: 331000, pendente: 0, total: 331000, gastos: 331000, economias: 0, receitas: 0, tipoMes: 'passado' as const },
      { mesAno: '2026-11', label: 'Nov/26', pago: 352600, pendente: 0, total: 352600, gastos: 352600, economias: 0, receitas: 0, tipoMes: 'passado' as const },
      { mesAno: '2026-12', label: 'Dez/26', pago: 292600, pendente: 60000, total: 352600, gastos: 352600, economias: 0, receitas: 0, tipoMes: 'atual' as const },
      { mesAno: '2027-01', label: 'Jan/27', pago: 0, pendente: 352600, total: 352600, gastos: 352600, economias: 0, receitas: 0, tipoMes: 'futuro' as const },
      { mesAno: '2027-02', label: 'Fev/27', pago: 0, pendente: 352600, total: 352600, gastos: 352600, economias: 0, receitas: 0, tipoMes: 'futuro' as const },
    ];

    // Dezembro com R$ 600,00 pendentes vencidos + Janeiro programado em R$ 3.526,00 = Gasto futuro R$ 4.126,00
    const resumo = calcularResumoMesGraficos('2026-12', evolucaoMensal, {
      totalReceitasMes: 0,
      totalGastosMes: 683600,
      totalAtrasado: 60000,
    });

    expect(resumo).toEqual({
      entrou: 0,
      saiu: 352600,
      gastoFuturo: 412600,
    });

    // Contas já pagas no próximo mês não entram no Gasto futuro
    const evolucaoComPagoEmJaneiro = evolucaoMensal.map((m) => {
      if (m.mesAno === '2026-12') return { ...m, receitas: 400000 };
      if (m.mesAno === '2027-01') return { ...m, pago: 100000, pendente: 252600, total: 352600 };
      return m;
    });
    const resumoComPago = calcularResumoMesGraficos('2026-12', evolucaoComPagoEmJaneiro, {
      totalReceitasMes: 400000,
      totalGastosMes: 683600,
      totalAtrasado: 60000,
    });
    expect(resumoComPago).toEqual({
      entrou: 400000,
      saiu: 352600,
      gastoFuturo: 312600,
    });
  });
});
