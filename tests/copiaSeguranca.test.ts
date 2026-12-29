import fs from 'fs';
import path from 'path';
import initSqlJs from 'sql.js';
import { describe, it, expect } from 'vitest';
import { criarSchema } from '../src/db/sqlite';
import {
  gerarNomeArquivoCopia,
  montarCopiaSeguranca,
  validarCopiaSeguranca,
  aplicarConfiguracoesDaCopia,
  contarRegistrosBanco,
  deveMostrarLembreteCopia,
  marcarLembreteCopiaVisto,
  registrarCopiaRealizada,
  obterInfoUltimaCopia,
  INTERVALO_LEMBRETE_COPIA_MS,
  CHAVE_ULTIMA_COPIA_USUARIO,
} from '../src/utils/copiaSeguranca';
import { STORAGE_KEY_PIN, STORAGE_KEY_RECUPERACAO } from '../src/utils/senhaAcesso';

function criarMockStorage(dadosIniciais: Record<string, string> = {}) {
  const store: Record<string, string> = { ...dadosIniciais };
  return {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    dump: () => ({ ...store }),
  };
}

async function criarBancoEmMemoria() {
  const wasmPath = path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
  const buf = fs.readFileSync(wasmPath);
  const wasmBinary = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const SQL = await initSqlJs({ wasmBinary });
  return { SQL, db: new SQL.Database() };
}

describe('Cópia de segurança do Em Dia', () => {
  it('gera cópia única com contas, receitas, parcelas, configurações e data no nome, sem incluir a senha', async () => {
    const { db } = await criarBancoEmMemoria();
    criarSchema(db);

    db.run("INSERT INTO categorias (id, nome, cor) VALUES (1, 'Moradia', '#2563eb');");
    db.run(
      "INSERT INTO contas (id, descricao, categoria_id, valor_total, tipo, forma_pagamento, data_criacao) VALUES (1, 'Aluguel', 1, 150000, 'unica', 'Pix', '2026-12-01');"
    );
    db.run(
      "INSERT INTO parcelas (id, conta_id, numero_parcela, total_parcelas, valor, data_vencimento, status) VALUES (1, 1, 1, 1, 150000, '2026-12-10', 'pendente');"
    );
    db.run(
      "INSERT INTO receitas (id, descricao, valor, data, observacoes, data_criacao) VALUES (1, 'Salário', 420000, '2026-12-05', 'Mensal', '2026-12-05');"
    );

    const storageOrigem = criarMockStorage({
      contas_dark_mode: 'true',
      em_dia_lembretes_contas: '[1]',
      em_dia_config_lembretes_vencimento: '{"habilitado":true,"horario":"08:30"}',
      [STORAGE_KEY_PIN]: '{"version":1,"saltBase64":"aaa","hashBase64":"bbb","iterations":100000,"length":4,"biometriaAtiva":false}',
      [STORAGE_KEY_RECUPERACAO]: '{"saltBase64":"ccc","hashBase64":"ddd","expiraEmMs":9999999,"tentativas":0}',
      em_dia_pin_tentativas_v1: '{"erros":2,"bloqueadoAteMs":0}',
    });

    const agora = new Date(2026, 11, 27, 15, 30, 0);
    const nomeArquivo = gerarNomeArquivoCopia(agora);
    expect(nomeArquivo).toBe('em-dia-copia-2026-12-27.json');

    const resumo = contarRegistrosBanco(db);
    expect(resumo).toEqual({
      categorias: 1,
      contas: 1,
      parcelas: 1,
      receitas: 1,
    });

    const copia = montarCopiaSeguranca(db.export(), {
      versaoApp: '10.0.39',
      storage: storageOrigem,
      agora,
      resumo,
    });

    const texto = JSON.stringify(copia);
    expect(texto).not.toContain(STORAGE_KEY_PIN);
    expect(texto).not.toContain(STORAGE_KEY_RECUPERACAO);
    expect(texto).not.toContain('em_dia_pin_tentativas_v1');
    expect(texto).not.toContain('saltBase64');
    expect(copia.configuracoes).toEqual({
      contas_dark_mode: 'true',
      em_dia_lembretes_contas: '[1]',
      em_dia_config_lembretes_vencimento: '{"habilitado":true,"horario":"08:30"}',
    });

    db.close();
  });

  it('valida e restaura contas, receitas, parcelas e configurações preservando a senha do aparelho destino', async () => {
    const { SQL, db: dbOrigem } = await criarBancoEmMemoria();
    criarSchema(dbOrigem);

    dbOrigem.run("INSERT INTO categorias (id, nome, cor) VALUES (1, 'Casa', '#10b981');");
    dbOrigem.run(
      "INSERT INTO contas (id, descricao, categoria_id, valor_total, tipo, forma_pagamento, data_criacao) VALUES (10, 'Internet', 1, 11990, 'unica', 'Débito', '2026-12-01');"
    );
    dbOrigem.run(
      "INSERT INTO parcelas (id, conta_id, numero_parcela, total_parcelas, valor, data_vencimento, status) VALUES (10, 10, 1, 1, 11990, '2026-12-20', 'pago');"
    );
    dbOrigem.run(
      "INSERT INTO receitas (id, descricao, valor, data, data_criacao) VALUES (5, 'Freelance', 85000, '2026-12-12', '2026-12-12');"
    );

    const storageOrigem = criarMockStorage({
      contas_dark_mode: 'true',
      em_dia_lembretes_contas: '[10]',
    });

    const copia = montarCopiaSeguranca(dbOrigem.export(), {
      versaoApp: '10.0.39',
      storage: storageOrigem,
      agora: new Date(2026, 11, 27, 10, 0, 0),
      resumo: contarRegistrosBanco(dbOrigem),
    });

    // Simula arquivo editado maliciosamente tentando injetar senha
    const copiaAdulterada: any = {
      ...copia,
      configuracoes: {
        ...copia.configuracoes,
        [STORAGE_KEY_PIN]: '{"version":1,"hack":true}',
      },
    };

    const validacao = validarCopiaSeguranca(JSON.stringify(copiaAdulterada));
    expect(validacao.valido).toBe(true);
    if (!validacao.valido) return;

    expect(validacao.dataFormatada).toBe('27/12/2026');
    expect(validacao.copia.configuracoes[STORAGE_KEY_PIN]).toBeUndefined();

    // Abre o banco restaurado e confere os mesmos registros
    const dbRestaurado = new SQL.Database(new Uint8Array(validacao.sqliteBuffer));
    expect(dbRestaurado.exec('SELECT id, descricao, valor_total FROM contas;')[0].values).toEqual([
      [10, 'Internet', 11990],
    ]);
    expect(dbRestaurado.exec('SELECT id, descricao, valor FROM receitas;')[0].values).toEqual([
      [5, 'Freelance', 85000],
    ]);
    expect(dbRestaurado.exec('SELECT id, valor, status FROM parcelas;')[0].values).toEqual([
      [10, 11990, 'pago'],
    ]);

    // Aplica configurações em um aparelho destino que já possui senha própria
    const senhaDestino = '{"version":1,"saltBase64":"DEST","hashBase64":"SENHA_DEST","iterations":100000,"length":6,"biometriaAtiva":true}';
    const storageDestino = criarMockStorage({
      contas_dark_mode: 'false',
      [STORAGE_KEY_PIN]: senhaDestino,
    });

    aplicarConfiguracoesDaCopia(validacao.copia.configuracoes, storageDestino);

    expect(storageDestino.getItem('contas_dark_mode')).toBe('true');
    expect(storageDestino.getItem('em_dia_lembretes_contas')).toBe('[10]');
    expect(storageDestino.getItem(STORAGE_KEY_PIN)).toBe(senhaDestino);

    dbOrigem.close();
    dbRestaurado.close();
  });

  it('recusa arquivos inválidos com mensagem simples sem alterar nenhum dado', () => {
    const casosInvalidos = [
      '',
      'isto não é json',
      JSON.stringify({ app: 'outro-app', formatoVersao: 1, criadoEm: '2026-12-27T10:00:00.000Z', bancoSqliteBase64: 'AAAA' }),
      JSON.stringify({ app: 'em-dia', formatoVersao: 99, criadoEm: '2026-12-27T10:00:00.000Z', bancoSqliteBase64: 'AAAA' }),
      JSON.stringify({ app: 'em-dia', formatoVersao: 1, criadoEm: 'data-invalida', bancoSqliteBase64: 'AAAA' }),
      JSON.stringify({ app: 'em-dia', formatoVersao: 1, criadoEm: '2026-12-27T10:00:00.000Z', bancoSqliteBase64: '###invalido###' }),
      JSON.stringify({ app: 'em-dia', formatoVersao: 1, criadoEm: '2026-12-27T10:00:00.000Z', bancoSqliteBase64: btoa('nao-eh-sqlite-valido') }),
    ];

    for (const conteudo of casosInvalidos) {
      const res = validarCopiaSeguranca(conteudo);
      expect(res.valido).toBe(false);
      if (!res.valido) {
        expect(res.erro).toContain('não é uma cópia válida do Em Dia');
        expect(res.erro).toContain('Nenhum dado foi alterado');
      }
    }
  });

  it('respeita o lembrete mensal discreto (no máximo uma vez a cada 30 dias)', () => {
    const agoraMs = new Date('2026-12-27T12:00:00.000Z').getTime();
    const storage = criarMockStorage();

    // Nunca fez cópia e nunca viu o lembrete -> deve mostrar
    expect(deveMostrarLembreteCopia(storage, agoraMs)).toBe(true);

    // Após marcar como visto, não repete dentro de 30 dias
    marcarLembreteCopiaVisto(storage, agoraMs);
    expect(deveMostrarLembreteCopia(storage, agoraMs + 10 * 24 * 60 * 60 * 1000)).toBe(false);
    expect(deveMostrarLembreteCopia(storage, agoraMs + INTERVALO_LEMBRETE_COPIA_MS + 1000)).toBe(true);

    // Após fazer cópia, também silencia por 30 dias
    const storageComCopia = criarMockStorage();
    registrarCopiaRealizada(storageComCopia, new Date(agoraMs));
    expect(storageComCopia.getItem(CHAVE_ULTIMA_COPIA_USUARIO)).toBeTruthy();
    expect(deveMostrarLembreteCopia(storageComCopia, agoraMs + 20 * 24 * 60 * 60 * 1000)).toBe(false);
    expect(deveMostrarLembreteCopia(storageComCopia, agoraMs + INTERVALO_LEMBRETE_COPIA_MS + 1000)).toBe(true);
  });

  it('mantém botões claros, confirmação com cancelar seguro e lembrete mensal integrados na UI', () => {
    const card = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/CardCopiaSeguranca.tsx'),
      'utf-8'
    );
    expect(card).toContain('Cópia de segurança');
    expect(card).toContain('Fazer cópia agora');
    expect(card).toContain('Restaurar cópia');
    expect(card).toContain('Os dados atuais deste aparelho serão substituídos');
    expect(card).toContain('Cancelar');
    expect(card).toContain('setCopiaPendente(null)');
    expect(card).toContain('não inclui a senha de acesso');
    expect(card).toContain('continuará valendo');
    expect(card).toContain('restaurada com sucesso');
    expect(card).toContain('Salvar em Documentos');
    expect(card).toContain('Salvar em Downloads');
    expect(card).toContain('Compartilhar');
    expect(card).toContain('Local onde foi guardada');
    expect(card).toContain('confirmacao-local-copia');

    const config = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ConfiguracoesView.tsx'),
      'utf-8'
    );
    expect(config).toContain('CardCopiaSeguranca');

    const app = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
    expect(app).toContain('deveMostrarLembreteCopia');
    expect(app).toContain('marcarLembreteCopiaVisto');
    expect(app).toContain('lembrete-copia-mensal');
  });

  it('salva e recupera data, nome do arquivo e local da última cópia realizada', () => {
    const storage = criarMockStorage();
    const agora = new Date(2026, 11, 28, 14, 25, 0);
    registrarCopiaRealizada(storage, agora, {
      fileName: 'em-dia-copia-2026-12-28.json',
      destino: 'downloads',
      localExibicao: 'Pasta Downloads',
    });

    const info = obterInfoUltimaCopia(storage);
    expect(info).toEqual({
      criadoEm: agora.toISOString(),
      fileName: 'em-dia-copia-2026-12-28.json',
      destino: 'downloads',
      localExibicao: 'Pasta Downloads',
    });
  });
});
