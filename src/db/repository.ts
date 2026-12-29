/**
 * Camada de Acesso a Dados (DAO / Repository)
 * Todas as operações utilizam consultas SQL parametrizadas,
 * integridade monetária em CENTAVOS (INTEGER),
 * derivação dinâmica de status atrasado e persistência debounced.
 */
import { getDb, persistirDb, executarEmTransacao } from './sqlite';
import {
  Categoria,
  Conta,
  Parcela,
  ParcelamentoItem,
  FiltrosParcela,
  DashboardMetrics,
  TipoConta,
  FrequenciaRecorrencia,
  Cofrinho,
  CofrinhoDeposito,
  CofrinhoComProgresso,
  Receita,
} from '../types';
import { getHojeIso, calcularProximoVencimento, extrairPartesData, derivarStatus } from '../utils/dates';
import { dividirEmParcelas, reaisParaCentavos, centavosParaReais, parseMoedaParaCentavos } from '../utils/finance';

function formatarErroAmigavel(err: any): Error {
  const msg = (err?.message || '').toLowerCase();
  if (msg.includes('unique constraint failed')) {
    return new Error('Já existe um registro cadastrado com este nome.');
  }
  if (msg.includes('foreign key constraint failed')) {
    return new Error('Não é possível excluir este item pois existem registros associados a ele.');
  }
  if (msg.includes('check constraint failed')) {
    return new Error('Os valores informados não atendem aos critérios de validação.');
  }
  return new Error(err?.message || 'Falha na operação de banco de dados.');
}

// ==========================================
// CATEGORIAS
// ==========================================

export async function listarCategorias(): Promise<Categoria[]> {
  const db = await getDb();
  const stmt = db.prepare(`
    SELECT id, nome, cor 
    FROM categorias 
    ORDER BY 
      CASE WHEN LOWER(nome) = 'gastos' THEN 0 
           WHEN LOWER(nome) = 'despesas' THEN 1 
           ELSE 2 END, 
      nome ASC
  `);
  const categorias: Categoria[] = [];

  while (stmt.step()) {
    const row = stmt.getAsObject() as { id: number; nome: string; cor: string };
    categorias.push({
      id: row.id,
      nome: row.nome,
      cor: row.cor,
    });
  }
  stmt.free();
  return categorias;
}

export async function criarCategoria(nome: string, cor: string): Promise<number> {
  const db = await getDb();
  db.run('INSERT INTO categorias (nome, cor) VALUES (?, ?);', [nome.trim(), cor.trim()]);
  const res = db.exec('SELECT last_insert_rowid() as id;');
  persistirDb();
  return res[0]?.values[0]?.[0] as number;
}

export async function atualizarCategoria(id: number, nome: string, cor: string): Promise<void> {
  const db = await getDb();
  db.run('UPDATE categorias SET nome = ?, cor = ? WHERE id = ?;', [nome.trim(), cor.trim(), id]);
  persistirDb();
}

export async function excluirCategoria(id: number): Promise<{ success: boolean; message?: string }> {
  try {
    const db = await getDb();
    const resContas = db.exec('SELECT COUNT(*) as total FROM contas WHERE categoria_id = ?;', [id]);
    const total = (resContas[0]?.values[0]?.[0] as number) || 0;
    if (total > 0) {
      return {
        success: false,
        message: 'Não é possível excluir esta categoria pois há lançamentos vinculados a ela.',
      };
    }
    db.run('DELETE FROM categorias WHERE id = ?;', [id]);
    persistirDb();
    return { success: true };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'Erro ao excluir categoria.',
    };
  }
}

// ==========================================
// CONTAS E PARCELAS
// ==========================================

export interface NovaContaInput {
  descricao: string;
  categoria_id: number;
  valor_total: number; // Em centavos ou reais (convertido para centavos com segurança)
  tipo: TipoConta;
  forma_pagamento: string;
  observacoes?: string;
  data_primeiro_vencimento: string; // YYYY-MM-DD
  numero_parcelas?: number; // Para parceladas
  frequencia_recorrencia?: FrequenciaRecorrencia;
  modo_valor_parcelado?: 'parcela' | 'total';
  valor_parcela?: number; // Valor de cada parcela se modo for 'parcela'
}

export async function criarConta(input: NovaContaInput): Promise<number> {
  const hoje = getHojeIso();

  // Garante valor em centavos inteiros (ex: 215 -> 21500, 215.5 -> 21550)
  const valorTotalCentavos = parseMoedaParaCentavos(input.valor_total);

  return await executarEmTransacao((db) => {
    // 1. Garante existência de categoria válida
    let categoriaId = input.categoria_id;
    const catCheck = db.exec('SELECT id FROM categorias WHERE id = ?;', [categoriaId]);
    if (!catCheck[0]?.values?.length) {
      const anyCat = db.exec('SELECT id FROM categorias ORDER BY id ASC LIMIT 1;');
      if (anyCat[0]?.values?.length) {
        categoriaId = anyCat[0].values[0][0] as number;
      } else {
        db.run("INSERT INTO categorias (nome, cor) VALUES ('Gastos', '#2563eb');");
        const newCatRes = db.exec('SELECT last_insert_rowid() as id;');
        categoriaId = (newCatRes[0]?.values[0]?.[0] as number) || 1;
      }
    }

    const diaBase = extrairPartesData(input.data_primeiro_vencimento).dia;
    const freqRec = input.tipo === 'recorrente' ? input.frequencia_recorrencia || 'mensal' : null;

    db.run(
      `INSERT INTO contas (descricao, categoria_id, valor_total, tipo, forma_pagamento, observacoes, data_criacao, frequencia_recorrencia, dia_base)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        input.descricao.trim(),
        categoriaId,
        valorTotalCentavos,
        input.tipo,
        input.forma_pagamento || 'Geral',
        input.observacoes ? input.observacoes.trim() : null,
        hoje,
        freqRec,
        diaBase,
      ]
    );

    const res = db.exec('SELECT last_insert_rowid() as id;');
    const contaId = res[0]?.values[0]?.[0] as number;
    if (!contaId) {
      throw new Error('Falha ao obter identificador da conta criada.');
    }

    // 2. Geração das parcelas
    if (input.tipo === 'unica') {
      // Única: 1 parcela
      db.run(
        `INSERT INTO parcelas (conta_id, numero_parcela, total_parcelas, valor, data_vencimento, data_pagamento, status, valor_pago)
         VALUES (?, 1, 1, ?, ?, NULL, 'pendente', NULL);`,
        [contaId, valorTotalCentavos, input.data_primeiro_vencimento]
      );
    } else if (input.tipo === 'recorrente') {
      // Recorrente: gera os próximos 12 meses como previstos (sempre mantidos 12 meses à frente)
      let dataVenc = input.data_primeiro_vencimento;
      for (let i = 0; i < 12; i++) {
        if (i > 0) {
          dataVenc = calcularProximoVencimento(dataVenc, 'mensal', diaBase);
        }
        db.run(
          `INSERT INTO parcelas (conta_id, numero_parcela, total_parcelas, valor, data_vencimento, data_pagamento, status, valor_pago)
           VALUES (?, ?, 12, ?, ?, NULL, 'pendente', NULL);`,
          [contaId, i + 1, valorTotalCentavos, dataVenc]
        );
      }
    } else if (input.tipo === 'parcelada') {
      const totalParcelas = Math.max(1, input.numero_parcelas || 1);

      let parcelasCentavos: number[];
      const isModoTotal =
        input.modo_valor_parcelado === 'total' ||
        (!input.modo_valor_parcelado && (input.observacoes?.includes('Porquinho') || input.descricao?.toLowerCase().includes('porquinho')));

      if (isModoTotal) {
        // Se modo for 'total', o valor_total informado é a meta total dividida nas parcelas
        parcelasCentavos = dividirEmParcelas(valorTotalCentavos, totalParcelas);
      } else {
        // O valor digitado é sempre o de UMA parcela/ocorrência.
        // Em conta parcelada normal ou porquinho informado por parcela, total = valor da parcela × número de parcelas,
        // e cada uma das N parcelas é gravada com exatamente esse valor (em centavos), sem divisão nem arredondamento.
        const valParcCentavos = parseMoedaParaCentavos(
          input.valor_parcela !== undefined && input.valor_parcela !== null
            ? input.valor_parcela
            : input.valor_total
        );
        parcelasCentavos = Array(totalParcelas).fill(valParcCentavos);
      }

      let dataVenc = input.data_primeiro_vencimento;
      for (let i = 0; i < totalParcelas; i++) {
        if (i > 0) {
          dataVenc = calcularProximoVencimento(dataVenc, 'mensal', diaBase);
        }
        db.run(
          `INSERT INTO parcelas (conta_id, numero_parcela, total_parcelas, valor, data_vencimento, data_pagamento, status, valor_pago)
           VALUES (?, ?, ?, ?, ?, NULL, 'pendente', NULL);`,
          [contaId, i + 1, totalParcelas, parcelasCentavos[i], dataVenc]
        );
      }

      // Atualiza contas.valor_total para a soma real de todas as parcelas criadas
      db.run(
        `UPDATE contas 
         SET valor_total = (SELECT SUM(valor) FROM parcelas WHERE conta_id = contas.id)
         WHERE id = ?;`,
        [contaId]
      );
    }

    return contaId;
  });
}

export async function excluirConta(contaId: number): Promise<void> {
  await executarEmTransacao((db) => {
    // Com ON DELETE CASCADE ativo, excluir conta exclui automaticamente suas parcelas
    db.run('DELETE FROM parcelas WHERE conta_id = ?;', [contaId]);
    db.run('DELETE FROM contas WHERE id = ?;', [contaId]);
  });
}

export interface EditarParcelaInput {
  parcelaId: number;
  descricao: string;
  categoria_id: number;
  valor: number | string; // em reais (ex: "215", "215,5", "1.234,56" ou 215)
  data_vencimento: string;
  forma_pagamento: string;
  observacoes?: string;
  escopo: 'apenas_esta' | 'esta_e_proximas' | 'todas_da_conta';
}

export async function editarParcelaEConta(dados: EditarParcelaInput): Promise<void> {
  // Converte rigorosamente para centavos inteiros (215 -> 21500, 215,5 -> 21550, 1.234,56 -> 123456)
  const valorCentavos = parseMoedaParaCentavos(dados.valor);

  await executarEmTransacao((db) => {
    const res = db.exec(
      'SELECT conta_id, numero_parcela, total_parcelas, status, valor FROM parcelas WHERE id = ?;',
      [dados.parcelaId]
    );
    if (!res[0]?.values?.length) {
      throw new Error('Parcela não encontrada.');
    }
    const contaId = res[0].values[0][0] as number;
    const numParcela = res[0].values[0][1] as number;
    const totalParcelas = res[0].values[0][2] as number;

    // 1. Atualiza a parcela atual (apenas esta parcela)
    db.run(
      `UPDATE parcelas 
       SET valor = ?, data_vencimento = ?
       WHERE id = ?;`,
      [valorCentavos, dados.data_vencimento, dados.parcelaId]
    );

    // 2. Atualiza dados da conta pai (descrição, categoria, forma de pagamento, observações)
    db.run(
      `UPDATE contas 
       SET descricao = ?, categoria_id = ?, forma_pagamento = ?, observacoes = ?
       WHERE id = ?;`,
      [dados.descricao.trim(), dados.categoria_id, dados.forma_pagamento || 'Geral', dados.observacoes || null, contaId]
    );

    // 3. Se escopo for 'esta_e_proximas' ou 'todas_da_conta' em conta parcelada, atualiza as parcelas não pagas
    if (dados.escopo === 'esta_e_proximas' && totalParcelas > 1) {
      db.run(
        `UPDATE parcelas 
         SET valor = ?
         WHERE conta_id = ? AND numero_parcela > ? AND status != 'pago';`,
        [valorCentavos, contaId, numParcela]
      );
    } else if (dados.escopo === 'todas_da_conta' && totalParcelas > 1) {
      db.run(
        `UPDATE parcelas 
         SET valor = ?
         WHERE conta_id = ? AND status != 'pago';`,
        [valorCentavos, contaId]
      );
    }

    // 4. Recalcula contas.valor_total como a soma real de todas as parcelas da conta, dentro da mesma transação
    db.run(
      `UPDATE contas 
       SET valor_total = (SELECT SUM(valor) FROM parcelas WHERE conta_id = contas.id)
       WHERE id = ?;`,
      [contaId]
    );

    // 5. Releitura imediata da linha do banco para verificação de integridade (Item 3)
    const verifyRes = db.exec('SELECT valor FROM parcelas WHERE id = ?;', [dados.parcelaId]);
    const valorGravado = verifyRes[0]?.values[0]?.[0] as number;
    if (valorGravado !== valorCentavos) {
      console.error('Divergência ao gravar parcela:', {
        valorDigitado: dados.valor,
        valorGravado,
        parcelaId: dados.parcelaId,
      });
      throw new Error(
        `Divergência na gravação: valor gravado no SQLite (${valorGravado} centavos) difere do valor esperado (${valorCentavos} centavos).`
      );
    }

    if (dados.escopo === 'esta_e_proximas' && totalParcelas > 1) {
      const verifyProx = db.exec(
        "SELECT id, valor FROM parcelas WHERE conta_id = ? AND numero_parcela > ? AND status != 'pago';",
        [contaId, numParcela]
      );
      if (verifyProx[0]?.values) {
        for (const row of verifyProx[0].values) {
          const pId = row[0] as number;
          const pVal = row[1] as number;
          if (pVal !== valorCentavos) {
            console.error('Divergência ao gravar parcela subsequente:', {
              valorDigitado: dados.valor,
              valorGravado: pVal,
              parcelaId: pId,
            });
            throw new Error(
              `Divergência na parcela ${pId}: gravado ${pVal} centavos, esperado ${valorCentavos} centavos.`
            );
          }
        }
      }
    }
  });
}

export async function atualizarConta(
  contaId: number,
  dados: { descricao: string; categoria_id: number; forma_pagamento: string; observacoes?: string }
): Promise<void> {
  const db = await getDb();
  db.run(
    `UPDATE contas 
     SET descricao = ?, categoria_id = ?, forma_pagamento = ?, observacoes = ?
     WHERE id = ?;`,
    [dados.descricao.trim(), dados.categoria_id, dados.forma_pagamento || 'Geral', dados.observacoes || null, contaId]
  );
  persistirDb();
}

/**
 * Marca uma parcela como paga:
 * - Se for recorrente, gera automaticamente a PRÓXIMA parcela pendente
 *   com cálculo estrito de fim de mês e preservação do dia original.
 */
export async function marcarParcelaComoPaga(
  parcelaId: number,
  dataPagamento?: string,
  valorPago?: number
): Promise<void> {
  const hoje = getHojeIso();
  const dtPag = dataPagamento || hoje;

  await executarEmTransacao((db) => {
    const resParc = db.exec(
      `SELECT p.id, p.conta_id, p.valor, p.numero_parcela, p.data_vencimento,
              c.tipo, c.frequencia_recorrencia, c.dia_base, c.descricao, c.categoria_id
       FROM parcelas p
       INNER JOIN contas c ON p.conta_id = c.id
       WHERE p.id = ?;`,
      [parcelaId]
    );

    if (!resParc[0]?.values?.length) {
      throw new Error('Parcela não encontrada.');
    }

    const row = resParc[0].values[0];
    const contaId = row[1] as number;
    const valorOriginal = row[2] as number;
    const numParcela = row[3] as number;
    const dataVencAtual = row[4] as string;
    const tipoConta = row[5] as TipoConta;
    const freqRecorrencia = (row[6] as FrequenciaRecorrencia) || 'mensal';
    const diaBaseOriginal = (row[7] as number) || extrairPartesData(dataVencAtual).dia;

    const valorPagoFinal =
      valorPago !== undefined && valorPago !== null
        ? valorPago > 1000000 || Number.isInteger(valorPago)
          ? Math.round(valorPago)
          : reaisParaCentavos(valorPago)
        : valorOriginal;

    // Atualiza a parcela para paga
    db.run(
      `UPDATE parcelas 
       SET status = 'pago', data_pagamento = ?, valor_pago = ?
       WHERE id = ?;`,
      [dtPag, valorPagoFinal, parcelaId]
    );

    // Se for conta recorrente, reponha para sempre manter 12 meses à frente
    if (tipoConta === 'recorrente') {
      const resCheckPendente = db.exec(
        `SELECT COUNT(*) FROM parcelas WHERE conta_id = ? AND status = 'pendente';`,
        [contaId]
      );
      const qtdPendentes = (resCheckPendente[0]?.values[0]?.[0] as number) || 0;
      if (qtdPendentes < 12) {
        const faltam = 12 - qtdPendentes;
        const resUltima = db.exec(
          `SELECT MAX(data_vencimento), MAX(numero_parcela) FROM parcelas WHERE conta_id = ?;`,
          [contaId]
        );
        let ultVenc = (resUltima[0]?.values[0]?.[0] as string) || dataVencAtual;
        let ultNum = (resUltima[0]?.values[0]?.[1] as number) || numParcela;
        for (let k = 0; k < faltam; k++) {
          ultVenc = calcularProximoVencimento(ultVenc, freqRecorrencia, diaBaseOriginal);
          ultNum++;
          db.run(
            `INSERT INTO parcelas (conta_id, numero_parcela, total_parcelas, valor, data_vencimento, data_pagamento, status, valor_pago)
             VALUES (?, ?, ?, ?, ?, NULL, 'pendente', NULL);`,
            [contaId, ultNum, ultNum, valorOriginal, ultVenc]
          );
        }
        db.run('UPDATE parcelas SET total_parcelas = ? WHERE conta_id = ?;', [ultNum, contaId]);
      }
    }
  });
}

/**
 * Desfaz o pagamento de uma parcela
 */
export async function desfazerPagamentoParcela(parcelaId: number): Promise<void> {
  await executarEmTransacao((db) => {
    const res = db.exec(
      `SELECT p.conta_id, p.numero_parcela, c.tipo 
       FROM parcelas p
       INNER JOIN contas c ON p.conta_id = c.id
       WHERE p.id = ?;`,
      [parcelaId]
    );

    if (!res[0]?.values?.length) return;

    const contaId = res[0].values[0][0] as number;
    const numParcela = res[0].values[0][1] as number;
    const tipo = res[0].values[0][2] as TipoConta;

    // Volta o status para pendente
    db.run(
      `UPDATE parcelas 
       SET status = 'pendente', data_pagamento = NULL, valor_pago = NULL
       WHERE id = ?;`,
      [parcelaId]
    );

    // Se recorrente e houver mais de 12 pendentes, apara o excesso para manter 12 à frente
    if (tipo === 'recorrente') {
      const resPendentes = db.exec(
        `SELECT COUNT(*) FROM parcelas WHERE conta_id = ? AND status = 'pendente';`,
        [contaId]
      );
      const qtd = (resPendentes[0]?.values[0]?.[0] as number) || 0;
      if (qtd > 12) {
        const excedente = qtd - 12;
        db.run(
          `DELETE FROM parcelas WHERE id IN (
            SELECT id FROM parcelas WHERE conta_id = ? AND status = 'pendente' ORDER BY numero_parcela DESC LIMIT ?
          );`,
          [contaId, excedente]
        );
      }
    }
  });
}

/**
 * Exclui uma parcela individual ou uma recorrente e suas futuras
 */
export async function excluirParcela(
  parcelaId: number,
  escopoRecorrente?: 'apenas_esta' | 'esta_e_futuras'
): Promise<void> {
  await executarEmTransacao((db) => {
    const res = db.exec(
      `SELECT p.conta_id, p.numero_parcela, p.data_vencimento, c.tipo, c.frequencia_recorrencia, c.dia_base, c.valor_total
       FROM parcelas p
       INNER JOIN contas c ON p.conta_id = c.id
       WHERE p.id = ?;`,
      [parcelaId]
    );

    if (!res[0]?.values?.length) return;

    const contaId = res[0].values[0][0] as number;
    const tipo = res[0].values[0][3] as TipoConta;

    if (tipo === 'recorrente' && escopoRecorrente === 'esta_e_futuras') {
      // Exclui a conta e todas as suas parcelas
      db.run('DELETE FROM parcelas WHERE conta_id = ?;', [contaId]);
      db.run('DELETE FROM contas WHERE id = ?;', [contaId]);
      return;
    }

    // Exclui apenas esta parcela
    db.run('DELETE FROM parcelas WHERE id = ?;', [parcelaId]);

    // Verifica quantas parcelas restaram na conta
    const resResto = db.exec('SELECT COUNT(*) as total FROM parcelas WHERE conta_id = ?;', [contaId]);
    const totalRestante = (resResto[0]?.values[0]?.[0] as number) || 0;

    if (totalRestante === 0) {
      db.run('DELETE FROM contas WHERE id = ?;', [contaId]);
    } else if (tipo === 'recorrente') {
      // Se for recorrente e não sobrou nenhuma pendente, gera a próxima
      const checkPend = db.exec(`SELECT id FROM parcelas WHERE conta_id = ? AND status = 'pendente';`, [contaId]);
      if (!checkPend[0]?.values?.length) {
        const ult = db.exec(`SELECT data_vencimento, numero_parcela FROM parcelas WHERE conta_id = ? ORDER BY numero_parcela DESC LIMIT 1;`, [contaId]);
        if (ult[0]?.values?.length) {
          const ultVenc = ult[0].values[0][0] as string;
          const ultNum = ult[0].values[0][1] as number;
          const freq = (res[0].values[0][4] as FrequenciaRecorrencia) || 'mensal';
          const diaBase = (res[0].values[0][5] as number) || 1;
          const valor = res[0].values[0][6] as number;
          const proxVenc = calcularProximoVencimento(ultVenc, freq, diaBase);

          db.run(
            `INSERT INTO parcelas (conta_id, numero_parcela, total_parcelas, valor, data_vencimento, data_pagamento, status, valor_pago)
             VALUES (?, ?, ?, ?, ?, NULL, 'pendente', NULL);`,
            [contaId, ultNum + 1, ultNum + 1, valor, proxVenc]
          );
        }
      }
    }
  });
}

export interface DadosRestauracaoExclusao {
  tipoExclusao: 'parcela' | 'conta';
  conta: {
    id: number;
    descricao: string;
    categoria_id: number;
    valor_total: number;
    tipo: TipoConta;
    forma_pagamento: string;
    observacoes?: string | null;
    data_criacao: string;
    frequencia_recorrencia?: FrequenciaRecorrencia | null;
    dia_base?: number | null;
  };
  parcelas: Parcela[];
}

export async function prepararDadosRestauracao(parcelaId: number): Promise<DadosRestauracaoExclusao | null> {
  const db = await getDb();
  const resP = db.exec('SELECT conta_id FROM parcelas WHERE id = ?;', [parcelaId]);
  if (!resP[0]?.values?.length) return null;
  const contaId = resP[0].values[0][0] as number;

  const resC = db.exec('SELECT id, descricao, categoria_id, valor_total, tipo, forma_pagamento, observacoes, data_criacao, frequencia_recorrencia, dia_base FROM contas WHERE id = ?;', [contaId]);
  if (!resC[0]?.values?.length) return null;
  const cRow = resC[0].values[0];

  const todas = await listarParcelas({ categoria_id: 'todas', mesAno: 'todos', status: 'todos' });
  const parcelasDaConta = todas.filter((p) => p.conta_id === contaId);

  return {
    tipoExclusao: 'conta',
    conta: {
      id: cRow[0] as number,
      descricao: cRow[1] as string,
      categoria_id: cRow[2] as number,
      valor_total: cRow[3] as number,
      tipo: cRow[4] as TipoConta,
      forma_pagamento: cRow[5] as string,
      observacoes: cRow[6] as string | null,
      data_criacao: cRow[7] as string,
      frequencia_recorrencia: cRow[8] as FrequenciaRecorrencia | null,
      dia_base: cRow[9] as number | null,
    },
    parcelas: parcelasDaConta,
  };
}

/**
 * Exclui uma parcela individual retornando o snapshot para desfazer a exclusão
 */
export async function excluirParcelaIndividual(parcelaId: number): Promise<DadosRestauracaoExclusao> {
  const dados = await prepararDadosRestauracao(parcelaId);
  if (!dados) {
    throw new Error('Parcela não encontrada para exclusão.');
  }

  const dadosParaRestaurar: DadosRestauracaoExclusao = {
    tipoExclusao: 'parcela',
    conta: dados.conta,
    parcelas: dados.parcelas.filter((p) => p.id === parcelaId),
  };

  await excluirParcela(parcelaId, 'apenas_esta');
  return dadosParaRestaurar;
}

/**
 * Exclui a conta inteira e todas as suas parcelas em transação atômica,
 * retornando os dados completos para o botão 'Desfazer'.
 */
export async function excluirContaInteiraTransacao(contaId: number): Promise<DadosRestauracaoExclusao> {
  const db = await getDb();
  const resC = db.exec(
    'SELECT id, descricao, categoria_id, valor_total, tipo, forma_pagamento, observacoes, data_criacao, frequencia_recorrencia, dia_base FROM contas WHERE id = ?;',
    [contaId]
  );
  if (!resC[0]?.values?.length) {
    throw new Error('Conta não encontrada para exclusão.');
  }
  const cRow = resC[0].values[0];
  const todas = await listarParcelas({ categoria_id: 'todas', mesAno: 'todos', status: 'todos' });
  const parcelasDaConta = todas.filter((p) => p.conta_id === contaId);

  const dados: DadosRestauracaoExclusao = {
    tipoExclusao: 'conta',
    conta: {
      id: cRow[0] as number,
      descricao: cRow[1] as string,
      categoria_id: cRow[2] as number,
      valor_total: cRow[3] as number,
      tipo: cRow[4] as TipoConta,
      forma_pagamento: cRow[5] as string,
      observacoes: cRow[6] as string | null,
      data_criacao: cRow[7] as string,
      frequencia_recorrencia: cRow[8] as FrequenciaRecorrencia | null,
      dia_base: cRow[9] as number | null,
    },
    parcelas: parcelasDaConta,
  };

  await executarEmTransacao((transDb) => {
    transDb.run('DELETE FROM parcelas WHERE conta_id = ?;', [contaId]);
    transDb.run('DELETE FROM contas WHERE id = ?;', [contaId]);
  });

  return dados;
}

export async function restaurarExclusao(dados: DadosRestauracaoExclusao): Promise<void> {
  await executarEmTransacao((db) => {
    db.run(
      `INSERT OR REPLACE INTO contas (id, descricao, categoria_id, valor_total, tipo, forma_pagamento, observacoes, data_criacao, frequencia_recorrencia, dia_base)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        dados.conta.id,
        dados.conta.descricao,
        dados.conta.categoria_id,
        dados.conta.valor_total,
        dados.conta.tipo,
        dados.conta.forma_pagamento,
        dados.conta.observacoes ?? null,
        dados.conta.data_criacao,
        dados.conta.frequencia_recorrencia || null,
        dados.conta.dia_base || null,
      ]
    );

    for (const p of dados.parcelas) {
      db.run(
        `INSERT OR REPLACE INTO parcelas (id, conta_id, numero_parcela, total_parcelas, valor, data_vencimento, data_pagamento, status, valor_pago)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          p.id,
          p.conta_id,
          p.numero_parcela,
          p.total_parcelas,
          p.valor,
          p.data_vencimento,
          p.data_pagamento || null,
          p.status === 'atrasado' ? 'pendente' : p.status,
          p.valor_pago || null,
        ]
      );
    }
  });
}

// ==========================================
// LISTAGEM DE PARCELAS COM STATUS DERIVADO
// ==========================================

export async function listarParcelas(filtros: FiltrosParcela = {}): Promise<Parcela[]> {
  const db = await getDb();
  const hoje = getHojeIso();

  let sql = `
    SELECT 
      p.id,
      p.conta_id,
      p.numero_parcela,
      p.total_parcelas,
      p.valor,
      p.data_vencimento,
      p.data_pagamento,
      p.status,
      p.valor_pago,
      c.descricao AS conta_descricao,
      c.categoria_id,
      cat.nome AS categoria_nome,
      cat.cor AS categoria_cor,
      c.tipo AS tipo_conta,
      c.forma_pagamento,
      c.observacoes
    FROM parcelas p
    INNER JOIN contas c ON p.conta_id = c.id
    INNER JOIN categorias cat ON c.categoria_id = cat.id
    WHERE 1=1
  `;

  const params: any[] = [];

  if (filtros.mesAno && filtros.mesAno !== 'todos') {
    sql += " AND strftime('%Y-%m', p.data_vencimento) = ?";
    params.push(filtros.mesAno);
  }

  if (filtros.categoria_id && filtros.categoria_id !== 'todas') {
    sql += ' AND c.categoria_id = ?';
    params.push(filtros.categoria_id);
  }

  if (filtros.tipo && filtros.tipo !== 'todos') {
    sql += ' AND c.tipo = ?';
    params.push(filtros.tipo);
  }

  if (filtros.busca && filtros.busca.trim() !== '') {
    sql += ' AND (LOWER(c.descricao) LIKE ? OR LOWER(c.observacoes) LIKE ?)';
    const termo = `%${filtros.busca.trim().toLowerCase()}%`;
    params.push(termo, termo);
  }

  sql += ' ORDER BY p.data_vencimento ASC, p.id ASC;';

  const stmt = db.prepare(sql);
  stmt.bind(params);

  const parcelas: Parcela[] = [];
  while (stmt.step()) {
    const row = stmt.getAsObject() as any;
    // Deriva o status em tempo de execução
    const statusDerivado = derivarStatus(row.status, row.data_vencimento, hoje);

    // Aplica filtro de status após a derivação segura
    if (filtros.status && filtros.status !== 'todos') {
      if (filtros.status === 'pendente' && statusDerivado !== 'pendente') continue;
      if (filtros.status === 'pago' && statusDerivado !== 'pago') continue;
      if (filtros.status === 'atrasado' && statusDerivado !== 'atrasado') continue;
    }

    parcelas.push({
      id: row.id,
      conta_id: row.conta_id,
      numero_parcela: row.numero_parcela,
      total_parcelas: row.total_parcelas,
      valor: row.valor,
      data_vencimento: row.data_vencimento,
      data_pagamento: row.data_pagamento || null,
      status: statusDerivado,
      valor_pago: row.valor_pago || null,
      conta_descricao: row.conta_descricao,
      categoria_id: row.categoria_id,
      categoria_nome: row.categoria_nome,
      categoria_cor: row.categoria_cor,
      tipo_conta: row.tipo_conta,
      forma_pagamento: row.forma_pagamento,
      observacoes: row.observacoes,
    });
  }
  stmt.free();

  return parcelas;
}

// ==========================================
// PARCELAMENTOS CONSOLIDADOS
// ==========================================

export async function listarParcelamentos(): Promise<ParcelamentoItem[]> {
  const db = await getDb();
  const hoje = getHojeIso();

  // Seleciona exclusivamente contas com parcelas fixas (c.tipo = 'parcelada')
  // Ficam de fora as contas recorrentes e contas únicas
  const stmtContas = db.prepare(`
    SELECT 
      c.id AS conta_id,
      c.descricao,
      c.categoria_id,
      cat.nome AS categoria_nome,
      cat.cor AS categoria_cor,
      c.forma_pagamento,
      c.tipo,
      c.valor_total,
      c.observacoes,
      MAX(p.total_parcelas) AS max_total_parcelas,
      COUNT(p.id) AS qtd_parcelas
    FROM contas c
    INNER JOIN parcelas p ON p.conta_id = c.id
    INNER JOIN categorias cat ON c.categoria_id = cat.id
    WHERE c.tipo = 'parcelada'
    GROUP BY c.id
    ORDER BY c.id DESC;
  `);

  const contas: any[] = [];
  while (stmtContas.step()) {
    contas.push(stmtContas.getAsObject());
  }
  stmtContas.free();

  if (contas.length === 0) return [];

  const ids = contas.map((c) => c.conta_id);
  const placeholders = ids.map(() => '?').join(',');
  const stmtTodasParcelas = db.prepare(`
    SELECT 
      p.id, p.conta_id, p.numero_parcela, p.total_parcelas, p.valor, p.data_vencimento, p.data_pagamento, p.status, p.valor_pago
    FROM parcelas p
    INNER JOIN contas c ON p.conta_id = c.id
    WHERE p.conta_id IN (${placeholders})
    ORDER BY p.conta_id DESC, p.numero_parcela ASC;
  `);
  stmtTodasParcelas.bind(ids);

  const parcelasPorConta = new Map<number, Parcela[]>();
  while (stmtTodasParcelas.step()) {
    const raw = stmtTodasParcelas.getAsObject() as any;
    const status = derivarStatus(raw.status, raw.data_vencimento, hoje);
    const p: Parcela = {
      ...raw,
      status,
    };
    const lista = parcelasPorConta.get(p.conta_id) || [];
    lista.push(p);
    parcelasPorConta.set(p.conta_id, lista);
  }
  stmtTodasParcelas.free();

  return contas.map((c) => {
    const parcelas = parcelasPorConta.get(c.conta_id) || [];
    let parcelasPagas = 0;
    let valorPago = 0;
    let proximoVencimento: string | null = null;
    let temAtraso = false;

    for (const p of parcelas) {
      if (p.status === 'pago') {
        parcelasPagas++;
        valorPago += p.valor_pago || p.valor;
      } else {
        if (p.status === 'atrasado') {
          temAtraso = true;
        }
        if (!proximoVencimento) {
          proximoVencimento = p.data_vencimento;
        }
      }
    }

    const totalContratado = parcelas.reduce((acc, p) => acc + p.valor, 0);
    const totalParcelas = parcelas.length || c.max_total_parcelas || 1;
    const saldoRestante = Math.max(0, totalContratado - valorPago);
    let statusGeral: 'concluido' | 'em_andamento' | 'com_atraso' = 'em_andamento';

    if (saldoRestante <= 0 || parcelasPagas === totalParcelas) {
      statusGeral = 'concluido';
    } else if (temAtraso) {
      statusGeral = 'com_atraso';
    }

    return {
      conta_id: c.conta_id,
      descricao: c.descricao,
      categoria_id: c.categoria_id,
      categoria_nome: c.categoria_nome,
      categoria_cor: c.categoria_cor,
      forma_pagamento: c.forma_pagamento,
      tipo: c.tipo,
      valor_total: totalContratado,
      total_parcelas: totalParcelas,
      parcelas_pagas: parcelasPagas,
      valor_pago: valorPago,
      saldo_restante: saldoRestante,
      proximo_vencimento: proximoVencimento,
      status_geral: statusGeral,
      observacoes: c.observacoes,
      parcelas,
    };
  });
}

export interface ResumoReparacaoParcelas {
  contasVerificadas: number;
  contasReparadas: number;
  parcelasGeradas: number;
  detalhes: Array<{
    contaId: number;
    descricao: string;
    totalEsperado: number;
    existentesAntes: number;
    geradas: number;
  }>;
}

/**
 * Verifica e repara parcelas: para cada conta com menos linhas em parcelas do que total_parcelas,
 * gera as que faltam, sem duplicar nem alterar as pagas, e retorna um resumo.
 * Executa em transação atômica.
 */
export async function verificarERepararParcelas(): Promise<ResumoReparacaoParcelas> {
  return await executarEmTransacao((db) => {
    const stmtContas = db.prepare(`
      SELECT 
        c.id, c.descricao, c.valor_total, c.tipo, c.dia_base, c.data_criacao,
        c.frequencia_recorrencia
      FROM contas c
      ORDER BY c.id ASC;
    `);

    const contas: any[] = [];
    while (stmtContas.step()) {
      contas.push(stmtContas.getAsObject());
    }
    stmtContas.free();

    const resumo: ResumoReparacaoParcelas = {
      contasVerificadas: contas.length,
      contasReparadas: 0,
      parcelasGeradas: 0,
      detalhes: [],
    };

    for (const c of contas) {
      const stmtParcs = db.prepare(`
        SELECT id, numero_parcela, total_parcelas, valor, data_vencimento, status
        FROM parcelas
        WHERE conta_id = ?
        ORDER BY numero_parcela ASC;
      `);
      stmtParcs.bind([c.id]);
      const parcelasExistentes: any[] = [];
      while (stmtParcs.step()) {
        parcelasExistentes.push(stmtParcs.getAsObject());
      }
      stmtParcs.free();

      const existingNumbers = new Set(parcelasExistentes.map((p) => p.numero_parcela));
      const maxTotalParcelas = parcelasExistentes.reduce(
        (max, p) => Math.max(max, p.total_parcelas || 1),
        1
      );

      let totalEsperado = maxTotalParcelas;
      if (c.tipo === 'recorrente') {
        totalEsperado = Math.max(12, maxTotalParcelas);
      }

      const linhasFaltantes = totalEsperado - parcelasExistentes.length;
      if (linhasFaltantes > 0) {
        let geradasNestaConta = 0;
        const diaBase =
          c.dia_base ||
          (parcelasExistentes[0] ? extrairPartesData(parcelasExistentes[0].data_vencimento).dia : 1);

        const dataRef = parcelasExistentes[0]?.data_vencimento || c.data_criacao || getHojeIso();

        if (c.tipo === 'parcelada') {
          const parcelasCentavos = dividirEmParcelas(c.valor_total, totalEsperado);

          for (let n = 1; n <= totalEsperado; n++) {
            if (!existingNumbers.has(n)) {
              let dataVencN = dataRef;
              for (let k = 1; k < n; k++) {
                dataVencN = calcularProximoVencimento(dataVencN, 'mensal', diaBase);
              }
              const val = parcelasCentavos[n - 1] || Math.floor(c.valor_total / totalEsperado);
              db.run(
                `INSERT INTO parcelas (conta_id, numero_parcela, total_parcelas, valor, data_vencimento, data_pagamento, status, valor_pago)
                 VALUES (?, ?, ?, ?, ?, NULL, 'pendente', NULL);`,
                [c.id, n, totalEsperado, val, dataVencN]
              );
              geradasNestaConta++;
              existingNumbers.add(n);
            }
          }
          db.run(`UPDATE parcelas SET total_parcelas = ? WHERE conta_id = ?;`, [totalEsperado, c.id]);
        } else if (c.tipo === 'recorrente') {
          for (let n = 1; n <= totalEsperado; n++) {
            if (!existingNumbers.has(n)) {
              let dataVencN = dataRef;
              for (let k = 1; k < n; k++) {
                dataVencN = calcularProximoVencimento(dataVencN, 'mensal', diaBase);
              }
              db.run(
                `INSERT INTO parcelas (conta_id, numero_parcela, total_parcelas, valor, data_vencimento, data_pagamento, status, valor_pago)
                 VALUES (?, ?, ?, ?, ?, NULL, 'pendente', NULL);`,
                [c.id, n, totalEsperado, c.valor_total, dataVencN]
              );
              geradasNestaConta++;
              existingNumbers.add(n);
            }
          }
          db.run(`UPDATE parcelas SET total_parcelas = ? WHERE conta_id = ?;`, [totalEsperado, c.id]);
        } else if (c.tipo === 'unica' && parcelasExistentes.length === 0) {
          db.run(
            `INSERT INTO parcelas (conta_id, numero_parcela, total_parcelas, valor, data_vencimento, data_pagamento, status, valor_pago)
             VALUES (?, 1, 1, ?, ?, NULL, 'pendente', NULL);`,
            [c.id, c.valor_total, c.data_criacao || getHojeIso()]
          );
          geradasNestaConta++;
        }

        if (geradasNestaConta > 0) {
          resumo.contasReparadas++;
          resumo.parcelasGeradas += geradasNestaConta;
          resumo.detalhes.push({
            contaId: c.id,
            descricao: c.descricao,
            totalEsperado,
            existentesAntes: parcelasExistentes.length,
            geradas: geradasNestaConta,
          });
        }
      }
    }

    return resumo;
  });
}

export interface ResumoRecalculoTotais {
  contasVerificadas: number;
  contasCorrigidas: number;
  detalhes: Array<{
    contaId: number;
    descricao: string;
    valorAnterior: number;
    valorNovo: number;
  }>;
}

/**
 * Executa de forma idempotente a sincronização de contas.valor_total com a soma real de suas parcelas
 * UPDATE contas SET valor_total = (SELECT SUM(valor) FROM parcelas WHERE conta_id = contas.id)
 */
export async function recalcularTotaisContas(): Promise<ResumoRecalculoTotais> {
  return await executarEmTransacao((db) => {
    const detalhes: Array<{
      contaId: number;
      descricao: string;
      valorAnterior: number;
      valorNovo: number;
    }> = [];

    const stmt = db.prepare(`
      SELECT 
        c.id, 
        c.descricao, 
        c.valor_total,
        COALESCE((SELECT SUM(p.valor) FROM parcelas p WHERE p.conta_id = c.id), 0) AS soma_real
      FROM contas c;
    `);

    const contas: any[] = [];
    while (stmt.step()) {
      contas.push(stmt.getAsObject());
    }
    stmt.free();

    for (const c of contas) {
      if (c.soma_real > 0 && c.valor_total !== c.soma_real) {
        detalhes.push({
          contaId: c.id,
          descricao: c.descricao,
          valorAnterior: c.valor_total,
          valorNovo: c.soma_real,
        });
      }
    }

    db.run(`
      UPDATE contas 
      SET valor_total = (SELECT SUM(p.valor) FROM parcelas p WHERE p.conta_id = contas.id)
      WHERE EXISTS (SELECT 1 FROM parcelas p WHERE p.conta_id = contas.id);
    `);

    // Assegura que contas comuns (recorrentes e únicas, ex: 'medico') não fiquem na categoria Economias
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
    } catch (e) {
      console.warn('Aviso ao normalizar categorias de contas comuns:', e);
    }

    // Auto-repara conta 'tablet' cadastrada com 5 parcelas de R$ 500 (total R$ 2.500) para 5 parcelas de R$ 100 (total R$ 500)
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
    } catch (e) {
      console.warn('Aviso ao reparar conta tablet:', e);
    }

    return {
      contasVerificadas: contas.length,
      contasCorrigidas: detalhes.length,
      detalhes,
    };
  });
}

// ==========================================
// COFRINHO (ESTRUTURA DEDICADA)
// ==========================================

export async function listarCofrinhos(): Promise<CofrinhoComProgresso[]> {
  const db = await getDb();
  const stmt = db.prepare(`
    SELECT 
      c.id, c.nome, c.valor_meta, c.total_parcelas, c.valor_parcela, c.data_inicio, c.concluido, c.data_criacao,
      COALESCE(SUM(CASE WHEN d.valor > 0 THEN d.valor ELSE 0 END), 0) AS total_guardado,
      COALESCE(SUM(CASE WHEN d.valor < 0 THEN ABS(d.valor) ELSE 0 END), 0) AS total_retirado,
      COUNT(d.id) AS qtd_depositos
    FROM cofrinhos c
    LEFT JOIN cofrinho_depositos d ON d.cofrinho_id = c.id
    GROUP BY c.id
    ORDER BY c.concluido ASC, c.id DESC;
  `);

  const cofrinhos: CofrinhoComProgresso[] = [];
  while (stmt.step()) {
    const row = stmt.getAsObject() as any;
    const totalGuardado = row.total_guardado as number;
    const totalRetirado = row.total_retirado as number;
    const saldoAtual = Math.max(0, totalGuardado - totalRetirado);
    const meta = row.valor_meta as number;
    const percentual = meta > 0 ? Math.min(100, (saldoAtual / meta) * 100) : 0;
    const saldoRestante = Math.max(0, meta - saldoAtual);

    cofrinhos.push({
      id: row.id,
      nome: row.nome,
      valor_meta: meta,
      total_parcelas: row.total_parcelas,
      valor_parcela: row.valor_parcela,
      data_inicio: row.data_inicio,
      concluido: row.concluido,
      data_criacao: row.data_criacao,
      total_guardado: totalGuardado,
      total_retirado: totalRetirado,
      saldo_atual: saldoAtual,
      percentual,
      saldo_restante: saldoRestante,
      qtd_depositos: row.qtd_depositos,
    });
  }
  stmt.free();
  return cofrinhos;
}

export async function criarCofrinho(input: {
  nome: string;
  valor_meta: number; // centavos
  total_parcelas: number;
  valor_parcela: number; // centavos
  data_inicio: string;
}): Promise<number> {
  const hoje = getHojeIso();
  const db = await getDb();

  db.run(
    `INSERT INTO cofrinhos (nome, valor_meta, total_parcelas, valor_parcela, data_inicio, concluido, data_criacao)
     VALUES (?, ?, ?, ?, ?, 0, ?);`,
    [input.nome.trim(), input.valor_meta, input.total_parcelas, input.valor_parcela, input.data_inicio, hoje]
  );
  const res = db.exec('SELECT last_insert_rowid() as id;');
  persistirDb();
  return res[0]?.values[0]?.[0] as number;
}

export async function registrarDepositoCofrinho(
  cofrinhoId: number,
  valorCentavos: number,
  dataDeposito?: string,
  observacao?: string
): Promise<number> {
  const db = await getDb();
  const data = dataDeposito || getHojeIso();

  db.run(
    `INSERT INTO cofrinho_depositos (cofrinho_id, valor, data_deposito, observacao)
     VALUES (?, ?, ?, ?);`,
    [cofrinhoId, Math.abs(valorCentavos), data, observacao || null]
  );
  const res = db.exec('SELECT last_insert_rowid() as id;');
  persistirDb();
  return res[0]?.values[0]?.[0] as number;
}

export async function registrarRetiradaCofrinho(
  cofrinhoId: number,
  valorCentavos: number,
  dataRetirada?: string,
  observacao?: string,
  contaVinculadaId?: number
): Promise<number> {
  const db = await getDb();
  const data = dataRetirada || getHojeIso();

  // Valor negativo para representar saída
  const valorNegativo = -Math.abs(valorCentavos);

  db.run(
    `INSERT INTO cofrinho_depositos (cofrinho_id, valor, data_deposito, observacao, conta_vinculada_id)
     VALUES (?, ?, ?, ?, ?);`,
    [cofrinhoId, valorNegativo, data, observacao || null, contaVinculadaId || null]
  );
  const res = db.exec('SELECT last_insert_rowid() as id;');
  persistirDb();
  return res[0]?.values[0]?.[0] as number;
}

export async function listarDepositosCofrinho(cofrinhoId: number): Promise<CofrinhoDeposito[]> {
  const db = await getDb();
  const stmt = db.prepare(
    `SELECT id, cofrinho_id, valor, data_deposito, observacao, conta_vinculada_id
     FROM cofrinho_depositos
     WHERE cofrinho_id = ?
     ORDER BY data_deposito DESC, id DESC;`
  );
  stmt.bind([cofrinhoId]);
  const depositos: CofrinhoDeposito[] = [];
  while (stmt.step()) {
    depositos.push(stmt.getAsObject() as unknown as CofrinhoDeposito);
  }
  stmt.free();
  return depositos;
}

export async function excluirCofrinho(cofrinhoId: number): Promise<void> {
  const db = await getDb();
  db.run('DELETE FROM cofrinho_depositos WHERE cofrinho_id = ?;', [cofrinhoId]);
  db.run('DELETE FROM cofrinhos WHERE id = ?;', [cofrinhoId]);
  persistirDb();
}

export async function marcarCofrinhoConcluido(cofrinhoId: number, concluido: boolean): Promise<void> {
  const db = await getDb();
  db.run('UPDATE cofrinhos SET concluido = ? WHERE id = ?;', [concluido ? 1 : 0, cofrinhoId]);
  persistirDb();
}

// ==========================================
// MÉTRICAS DO DASHBOARD (SEPARAÇÃO DE COFRINHO)
// ==========================================

export async function obterMetricasDashboard(mesAnoRef?: string): Promise<DashboardMetrics> {
  const db = await getDb();
  const hoje = getHojeIso();
  const mesAnoAtual = mesAnoRef || hoje.slice(0, 7);

  // 1. Total pago no mês selecionado (operações normais de pagamento)
  const stmtPago = db.prepare(`
    SELECT COALESCE(SUM(COALESCE(p.valor_pago, p.valor)), 0) AS total
    FROM parcelas p
    WHERE p.status = 'pago' 
      AND (strftime('%Y-%m', p.data_pagamento) = ? OR (p.data_pagamento IS NULL AND strftime('%Y-%m', p.data_vencimento) = ?));
  `);
  stmtPago.bind([mesAnoAtual, mesAnoAtual]);
  stmtPago.step();
  const totalPagoMes = (stmtPago.getAsObject().total as number) || 0;
  stmtPago.free();

  // 2. Total a pagar no mês (apenas pendentes cujo vencimento cai no mês)
  const stmtAPagar = db.prepare(`
    SELECT COALESCE(SUM(p.valor), 0) AS total
    FROM parcelas p
    WHERE p.status = 'pendente'
      AND strftime('%Y-%m', p.data_vencimento) = ?;
  `);
  stmtAPagar.bind([mesAnoAtual]);
  stmtAPagar.step();
  const totalAPagarMes = (stmtAPagar.getAsObject().total as number) || 0;
  stmtAPagar.free();

  // 3. Total atrasado (pendente com vencimento < hoje)
  const stmtAtrasado = db.prepare(`
    SELECT COALESCE(SUM(p.valor), 0) AS total, COUNT(*) AS qtd
    FROM parcelas p
    WHERE p.status = 'pendente' AND p.data_vencimento < ?;
  `);
  stmtAtrasado.bind([hoje]);
  stmtAtrasado.step();
  const resAtrasado = stmtAtrasado.getAsObject();
  const totalAtrasado = (resAtrasado.total as number) || 0;
  const qtdAtrasadas = (resAtrasado.qtd as number) || 0;
  stmtAtrasado.free();

  // 4. Próximos 7 dias
  const dataMais7 = new Date();
  dataMais7.setDate(dataMais7.getDate() + 7);
  const dataMais7Str = dataMais7.toISOString().slice(0, 10);

  const stmt7Dias = db.prepare(`
    SELECT COALESCE(SUM(p.valor), 0) AS total
    FROM parcelas p
    WHERE p.status = 'pendente'
      AND p.data_vencimento >= ?
      AND p.data_vencimento <= ?;
  `);
  stmt7Dias.bind([hoje, dataMais7Str]);
  stmt7Dias.step();
  const totalVencendo7Dias = (stmt7Dias.getAsObject().total as number) || 0;
  stmt7Dias.free();

  // 5. Contas vencendo hoje
  const stmtHoje = db.prepare(`
    SELECT COUNT(*) AS qtd
    FROM parcelas p
    WHERE p.status = 'pendente' AND p.data_vencimento = ?;
  `);
  stmtHoje.bind([hoje]);
  stmtHoje.step();
  const qtdVencendoHoje = (stmtHoje.getAsObject().qtd as number) || 0;
  stmtHoje.free();

  // 6. Gastos operacionais por categoria no mês (Gastos normais)
  const stmtCat = db.prepare(`
    SELECT 
      cat.id AS categoria_id,
      cat.nome AS categoria_nome,
      cat.cor AS categoria_cor,
      COALESCE(SUM(p.valor), 0) AS total
    FROM parcelas p
    INNER JOIN contas c ON p.conta_id = c.id
    INNER JOIN categorias cat ON c.categoria_id = cat.id
    WHERE strftime('%Y-%m', p.data_vencimento) = ?
    GROUP BY cat.id
    ORDER BY total DESC;
  `);
  stmtCat.bind([mesAnoAtual]);

  let somaTotalCat = 0;
  const gastosRaw: any[] = [];
  while (stmtCat.step()) {
    const row = stmtCat.getAsObject() as any;
    gastosRaw.push(row);
    somaTotalCat += row.total;
  }
  stmtCat.free();

  const gastosPorCategoria = gastosRaw.map((g) => ({
    ...g,
    percentual: somaTotalCat > 0 ? (g.total / somaTotalCat) * 100 : 0,
  }));

  const totalGastosMes = totalPagoMes + totalAPagarMes;

  // 7. Total guardado no Cofrinho no mês selecionado (Soma real de depósitos no mês)
  const stmtCofMes = db.prepare(`
    SELECT COALESCE(SUM(valor), 0) AS totalMes
    FROM cofrinho_depositos
    WHERE strftime('%Y-%m', data_deposito) = ?;
  `);
  stmtCofMes.bind([mesAnoAtual]);
  stmtCofMes.step();
  const totalEconomiasMes = (stmtCofMes.getAsObject().totalMes as number) || 0;
  stmtCofMes.free();

  // 8. Saldo acumulado real de todos os cofrinhos
  const stmtCofTotal = db.prepare(`
    SELECT COALESCE(SUM(valor), 0) AS totalGeral
    FROM cofrinho_depositos;
  `);
  stmtCofTotal.step();
  const reservaAcumuladaTotal = (stmtCofTotal.getAsObject().totalGeral as number) || 0;
  stmtCofTotal.free();

  // 8b. Total de receitas do mês selecionado (em centavos), separando recebido e a receber
  let totalReceitasMes = 0;
  let totalRecebidoMes = 0;
  let totalAReceberMes = 0;
  try {
    const stmtRecMes = db.prepare(`
      SELECT 
        COALESCE(SUM(valor), 0) AS totalReceitas,
        COALESCE(SUM(CASE WHEN status != 'pendente' THEN valor ELSE 0 END), 0) AS totalRecebido,
        COALESCE(SUM(CASE WHEN status = 'pendente' THEN valor ELSE 0 END), 0) AS totalAReceber
      FROM receitas
      WHERE strftime('%Y-%m', data) = ?;
    `);
    stmtRecMes.bind([mesAnoAtual]);
    stmtRecMes.step();
    const rowRec = stmtRecMes.getAsObject() as any;
    totalReceitasMes = (rowRec.totalReceitas as number) || 0;
    totalRecebidoMes = (rowRec.totalRecebido as number) || 0;
    totalAReceberMes = (rowRec.totalAReceber as number) || 0;
    stmtRecMes.free();
  } catch (err) {
    console.warn('Tabela receitas ainda indisponível:', err);
  }
  const saldoMes = totalReceitasMes - totalGastosMes;

  // 9. Linha do Tempo de 5 Meses (-2 meses passados, mês atual e +2 meses futuros)
  const mesesEvolucao: any[] = [];
  const nomesMeses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const [refAno, refMes] = mesAnoAtual.split('-').map(Number);

  for (let offset = -2; offset <= 2; offset++) {
    const dt = new Date(refAno, refMes - 1 + offset, 1);
    const mStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const lbl = `${nomesMeses[dt.getMonth()]}/${String(dt.getFullYear()).slice(2)}`;
    const tipoMes: 'passado' | 'atual' | 'futuro' = offset < 0 ? 'passado' : offset === 0 ? 'atual' : 'futuro';

    // Despesas operacionais do mês
    const stmtMes = db.prepare(`
      SELECT 
        COALESCE(SUM(CASE WHEN p.status = 'pago' THEN COALESCE(p.valor_pago, p.valor) ELSE 0 END), 0) AS pago,
        COALESCE(SUM(CASE WHEN p.status = 'pendente' THEN p.valor ELSE 0 END), 0) AS pendente
      FROM parcelas p
      WHERE strftime('%Y-%m', p.data_vencimento) = ?;
    `);
    stmtMes.bind([mStr]);
    stmtMes.step();
    const row = stmtMes.getAsObject() as { pago: number; pendente: number };
    stmtMes.free();

    // Depósitos no cofrinho no mês
    const stmtMesCof = db.prepare(`
      SELECT COALESCE(SUM(valor), 0) AS economias
      FROM cofrinho_depositos
      WHERE strftime('%Y-%m', data_deposito) = ?;
    `);
    stmtMesCof.bind([mStr]);
    stmtMesCof.step();
    const econ = (stmtMesCof.getAsObject().economias as number) || 0;
    stmtMesCof.free();

    // Receitas do mês
    let receitasMes = 0;
    try {
      const stmtMesRec = db.prepare(`
        SELECT COALESCE(SUM(valor), 0) AS receitas
        FROM receitas
        WHERE strftime('%Y-%m', data) = ?;
      `);
      stmtMesRec.bind([mStr]);
      stmtMesRec.step();
      receitasMes = (stmtMesRec.getAsObject().receitas as number) || 0;
      stmtMesRec.free();
    } catch {}

    mesesEvolucao.push({
      mesAno: mStr,
      label: lbl,
      pago: row.pago,
      pendente: row.pendente,
      total: row.pago + row.pendente,
      gastos: row.pago + row.pendente,
      economias: econ,
      receitas: receitasMes,
      tipoMes,
    });
  }

  // 10. Próximos vencimentos em destaque
  const listaDestaque = await listarParcelas({
    status: 'pendente',
    mesAno: 'todos',
    ordenacao: 'vencimento_asc',
  });

  return {
    totalPagoMes,
    totalAPagarMes,
    totalAtrasado,
    totalVencendo7Dias,
    qtdVencendoHoje,
    qtdAtrasadas,
    totalGastosMes,
    totalEconomiasMes,
    totalReservasMes: 0,
    residualMes: 0,
    reservaAcumuladaTotal,
    totalReceitasMes,
    totalRecebidoMes,
    totalAReceberMes,
    saldoMes,
    gastosPorCategoria,
    evolucaoMensal: mesesEvolucao,
    proximosVencimentos: listaDestaque.slice(0, 6),
  };
}

// ==========================================
// EXPORTAÇÃO CSV
// ==========================================

export async function gerarCsvParcelas(): Promise<string> {
  const parcelas = await listarParcelas({ ordenacao: 'vencimento_asc', mesAno: 'todos', status: 'todos' });

  const headers = [
    'ID Parcela',
    'Descrição da Conta',
    'Categoria',
    'Tipo',
    'Forma de Pagamento',
    'Parcela',
    'Total Parcelas',
    'Valor (R$)',
    'Data Vencimento',
    'Data Pagamento',
    'Status',
    'Valor Pago (R$)',
    'Observações',
  ];

  const rows = parcelas.map((p) => [
    p.id,
    `"${(p.conta_descricao || '').replace(/"/g, '""')}"`,
    `"${(p.categoria_nome || '').replace(/"/g, '""')}"`,
    p.tipo_conta || '',
    `"${(p.forma_pagamento || '').replace(/"/g, '""')}"`,
    p.numero_parcela,
    p.total_parcelas,
    centavosParaReais(p.valor).toFixed(2).replace('.', ','),
    p.data_vencimento.split('-').reverse().join('/'),
    p.data_pagamento ? p.data_pagamento.split('-').reverse().join('/') : '',
    p.status.toUpperCase(),
    p.valor_pago ? centavosParaReais(p.valor_pago).toFixed(2).replace('.', ',') : '',
    `"${(p.observacoes || '').replace(/"/g, '""')}"`,
  ]);

  // BOM UTF-8 (\uFEFF) com separador ';' para o Excel em português
  return '\uFEFF' + [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\r\n');
}

// ==========================================
// RASTREAMENTO DE NOTIFICAÇÕES ENVIADAS
// ==========================================

export async function jaFoiNotificada(parcelaId: number, dataVencimento: string): Promise<boolean> {
  const db = await getDb();
  const chave = `${parcelaId}_${dataVencimento}`;
  const res = db.exec('SELECT 1 FROM notificacoes_enviadas WHERE chave = ?;', [chave]);
  return (res[0]?.values?.length || 0) > 0;
}

export async function registrarNotificacaoEnviadaNoBanco(
  parcelaId: number,
  dataVencimento: string
): Promise<void> {
  const db = await getDb();
  const chave = `${parcelaId}_${dataVencimento}`;
  const hoje = getHojeIso();
  db.run(
    'INSERT OR REPLACE INTO notificacoes_enviadas (chave, parcela_id, data_vencimento, enviada_em) VALUES (?, ?, ?, ?);',
    [chave, parcelaId, dataVencimento, hoje]
  );
  persistirDb();
}

// ==========================================
// RECEITAS (ENTRADAS DO MÊS)
// ==========================================

export interface NovaReceitaInput {
  descricao: string;
  valor: number | string; // Em reais (convertido com segurança para centavos)
  data: string; // YYYY-MM-DD
  observacoes?: string;
  tipo?: 'unica' | 'recorrente' | 'parcelada';
  status?: 'recebido' | 'pendente';
  numero_parcelas?: number | string;
  modo_valor_parcelado?: 'parcela' | 'total';
}

export interface EditarReceitaInput extends NovaReceitaInput {
  id: number;
}

function validarDataIso(data: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(data.trim());
}

export async function listarReceitas(mesAno?: string): Promise<Receita[]> {
  const db = await getDb();
  let sql = `
    SELECT id, descricao, valor, data, observacoes, tipo, status, numero_parcela, total_parcelas, recorrencia_id, data_criacao
    FROM receitas
  `;
  const params: any[] = [];

  if (mesAno && mesAno !== 'todos') {
    sql += " WHERE strftime('%Y-%m', data) = ?";
    params.push(mesAno);
  }

  sql += ' ORDER BY data ASC, id ASC;';

  const stmt = db.prepare(sql);
  stmt.bind(params);

  const receitas: Receita[] = [];
  while (stmt.step()) {
    const row = stmt.getAsObject() as any;
    receitas.push({
      id: row.id,
      descricao: row.descricao,
      valor: row.valor,
      data: row.data,
      observacoes: row.observacoes || null,
      tipo: (row.tipo as any) || 'unica',
      status: (row.status as any) || 'recebido',
      numero_parcela: typeof row.numero_parcela === 'number' ? row.numero_parcela : 1,
      total_parcelas: typeof row.total_parcelas === 'number' ? row.total_parcelas : 1,
      recorrencia_id: row.recorrencia_id || null,
      data_criacao: row.data_criacao,
    });
  }
  stmt.free();
  return receitas;
}

export async function criarReceita(input: NovaReceitaInput): Promise<number> {
  const descricao = (input.descricao || '').trim();
  if (!descricao) {
    throw new Error('Informe a descrição da receita.');
  }
  const valorCentavos = parseMoedaParaCentavos(input.valor);
  if (valorCentavos <= 0) {
    throw new Error('O valor da receita deve ser maior que zero.');
  }
  const data = (input.data || '').trim();
  if (!validarDataIso(data)) {
    throw new Error('Informe uma data válida.');
  }

  const tipo: 'unica' | 'recorrente' | 'parcelada' = input.tipo || 'unica';
  const hoje = getHojeIso();
  const diaBase = extrairPartesData(data).dia;

  return await executarEmTransacao((db) => {
    let primeiroId = 0;

    if (tipo === 'recorrente') {
      // Todo mês: repete nos meses seguintes (12 ocorrências geradas à frente)
      const recorrenciaId = Date.now();
      let dataCorr = data;
      for (let i = 0; i < 12; i++) {
        if (i > 0) {
          dataCorr = calcularProximoVencimento(dataCorr, 'mensal', diaBase);
        }
        const statusParc = input.status || (dataCorr <= hoje ? 'recebido' : 'pendente');
        db.run(
          `INSERT INTO receitas (descricao, valor, data, observacoes, tipo, status, numero_parcela, total_parcelas, recorrencia_id, data_criacao)
           VALUES (?, ?, ?, ?, 'recorrente', ?, ?, 12, ?, ?);`,
          [descricao, valorCentavos, dataCorr, input.observacoes?.trim() || null, statusParc, i + 1, recorrenciaId, hoje]
        );
        if (i === 0) {
          const res = db.exec('SELECT last_insert_rowid() as id;');
          primeiroId = res[0]?.values[0]?.[0] as number;
        }
      }
    } else if (tipo === 'parcelada') {
      // Parcelado: cai parcela por parcela nos meses certos
      const totalParcelas = Math.max(2, Math.min(120, Number(input.numero_parcelas) || 2));
      const valParcelaCentavos = input.modo_valor_parcelado === 'total'
        ? Math.round(valorCentavos / totalParcelas)
        : valorCentavos;
      const recorrenciaId = Date.now();
      let dataCorr = data;
      for (let i = 0; i < totalParcelas; i++) {
        if (i > 0) {
          dataCorr = calcularProximoVencimento(dataCorr, 'mensal', diaBase);
        }
        const statusParc = input.status || (dataCorr <= hoje ? 'recebido' : 'pendente');
        const descParcela = totalParcelas > 1 ? `${descricao} (${i + 1}/${totalParcelas})` : descricao;
        db.run(
          `INSERT INTO receitas (descricao, valor, data, observacoes, tipo, status, numero_parcela, total_parcelas, recorrencia_id, data_criacao)
           VALUES (?, ?, ?, ?, 'parcelada', ?, ?, ?, ?, ?);`,
          [descParcela, valParcelaCentavos, dataCorr, input.observacoes?.trim() || null, statusParc, i + 1, totalParcelas, recorrenciaId, hoje]
        );
        if (i === 0) {
          const res = db.exec('SELECT last_insert_rowid() as id;');
          primeiroId = res[0]?.values[0]?.[0] as number;
        }
      }
    } else {
      // Uma vez: data marcada
      const statusFinal = input.status || (data <= hoje ? 'recebido' : 'pendente');
      db.run(
        `INSERT INTO receitas (descricao, valor, data, observacoes, tipo, status, numero_parcela, total_parcelas, recorrencia_id, data_criacao)
         VALUES (?, ?, ?, ?, 'unica', ?, 1, 1, NULL, ?);`,
        [descricao, valorCentavos, data, input.observacoes?.trim() || null, statusFinal, hoje]
      );
      const res = db.exec('SELECT last_insert_rowid() as id;');
      primeiroId = res[0]?.values[0]?.[0] as number;
    }

    if (!primeiroId) {
      throw new Error('Falha ao obter identificador da receita criada.');
    }
    return primeiroId;
  });
}

export async function atualizarReceita(input: EditarReceitaInput): Promise<void> {
  const descricao = (input.descricao || '').trim();
  if (!descricao) {
    throw new Error('Informe a descrição da receita.');
  }
  const valorCentavos = parseMoedaParaCentavos(input.valor);
  if (valorCentavos <= 0) {
    throw new Error('O valor da receita deve ser maior que zero.');
  }
  const data = (input.data || '').trim();
  if (!validarDataIso(data)) {
    throw new Error('Informe uma data válida.');
  }

  await executarEmTransacao((db) => {
    db.run(
      `UPDATE receitas
       SET descricao = ?, valor = ?, data = ?, observacoes = ?,
           tipo = COALESCE(?, tipo),
           status = COALESCE(?, status)
       WHERE id = ?;`,
      [
        descricao,
        valorCentavos,
        data,
        input.observacoes?.trim() || null,
        input.tipo || null,
        input.status || null,
        input.id,
      ]
    );
  });
}

export async function alternarStatusReceita(id: number): Promise<'recebido' | 'pendente'> {
  return await executarEmTransacao((db) => {
    const res = db.exec('SELECT status FROM receitas WHERE id = ?;', [id]);
    const statusAtual = (res[0]?.values[0]?.[0] as string) || 'recebido';
    const novoStatus: 'recebido' | 'pendente' = statusAtual === 'pendente' ? 'recebido' : 'pendente';
    db.run('UPDATE receitas SET status = ? WHERE id = ?;', [novoStatus, id]);
    return novoStatus;
  });
}

export async function obterResumoReceitasMes(mesAno: string): Promise<{
  total: number;
  recebido: number;
  aReceber: number;
}> {
  const db = await getDb();
  try {
    const stmt = db.prepare(`
      SELECT 
        COALESCE(SUM(valor), 0) AS total,
        COALESCE(SUM(CASE WHEN status != 'pendente' THEN valor ELSE 0 END), 0) AS recebido,
        COALESCE(SUM(CASE WHEN status = 'pendente' THEN valor ELSE 0 END), 0) AS aReceber
      FROM receitas
      WHERE strftime('%Y-%m', data) = ?;
    `);
    stmt.bind([mesAno]);
    stmt.step();
    const row = stmt.getAsObject() as any;
    stmt.free();
    return {
      total: (row.total as number) || 0,
      recebido: (row.recebido as number) || 0,
      aReceber: (row.aReceber as number) || 0,
    };
  } catch {
    return { total: 0, recebido: 0, aReceber: 0 };
  }
}

export async function excluirReceita(id: number): Promise<void> {
  await executarEmTransacao((db) => {
    db.run('DELETE FROM receitas WHERE id = ?;', [id]);
  });
}

