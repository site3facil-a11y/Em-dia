import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { compararVersoes } from '../src/utils/versao';
import {
  checarAtualizacaoAuto,
  adiarAvisoAtualizacao,
  foiAdiadoRecentemente,
  limparIntervaloChecagem,
  registrarAtualizacaoAplicada,
  consumirConfirmacaoAtualizacao,
  resumirNotasVersao,
  URL_VERSION_JSON,
} from '../src/utils/autoUpdater';
import { deveBloquearNavegacaoAtualizacao } from '../src/components/ModalAtualizacao';

describe('compararVersoes e validação de releases', () => {
  it('deve comparar versões semânticas corretamente com ou sem prefixo v', () => {
    expect(compararVersoes('v1.0.6', '1.0.5')).toBe(1);
    expect(compararVersoes('1.0.5', '1.0.6')).toBe(-1);
    expect(compararVersoes('1.0.6', '1.0.6')).toBe(0);
    expect(compararVersoes('v1.1.0', 'v1.0.9')).toBe(1);
    expect(compararVersoes('2.0.0', 'v1.99.99')).toBe(1);
  });

  it('deve identificar corretamente a presença do asset dist.zip ignorando maiúsculas e minúsculas', () => {
    const assetsValidos = [
      { name: 'release.txt', browser_download_url: 'https://example.com/txt' },
      { name: 'DIST.ZIP', browser_download_url: 'https://example.com/dist.zip', size: 1048576 },
    ];
    const assetDist = assetsValidos.find((a) => a.name.toLowerCase() === 'dist.zip');
    expect(assetDist).toBeDefined();
    expect(assetDist?.browser_download_url).toBe('https://example.com/dist.zip');
    expect(assetDist?.size).toBe(1048576);

    const assetsSemDist = [
      { name: 'source.tar.gz', browser_download_url: 'https://example.com/source' },
    ];
    const assetFaltando = assetsSemDist.find((a) => a.name.toLowerCase() === 'dist.zip');
    expect(assetFaltando).toBeUndefined();
  });

  it('deve processar o payload de version.json do GitHub Pages corretamente', () => {
    const versionPayload = {
      version: '1.0.10',
      url: 'https://site3facil-a11y.github.io/Em-dia/dist-1.0.10.zip',
      size: 2450000,
      notes: 'Melhorias de desempenho e correções gerais.',
    };

    expect(compararVersoes(versionPayload.version, '1.0.9')).toBe(1);
    expect(compararVersoes(versionPayload.version, '1.0.10')).toBe(0);
    expect(compararVersoes(versionPayload.version, '1.0.11')).toBe(-1);
    expect(versionPayload.url).toContain('dist-1.0.10.zip');
  });

  it('deve bloquear download e exigir novo APK quando nativeBuild do release for maior que o instalado (Item 6)', () => {
    const appNativeBuild = 3;

    const releaseMesmoBuild = {
      version: '1.0.28',
      url: 'https://site3facil-a11y.github.io/Em-dia/dist-1.0.28.zip',
      nativeBuild: 3,
    };
    const deveBaixarMesmoBuild = releaseMesmoBuild.nativeBuild <= appNativeBuild;
    expect(deveBaixarMesmoBuild).toBe(true);

    const releaseBuildSuperior = {
      version: '1.1.0',
      url: 'https://site3facil-a11y.github.io/Em-dia/dist-1.1.0.zip',
      nativeBuild: 4,
    };
    const exigeNovoApk = releaseBuildSuperior.nativeBuild > appNativeBuild;
    expect(exigeNovoApk).toBe(true);

    const mensagemExibida = exigeNovoApk
      ? `Esta atualização exige instalar o APK mais recente (versão ${releaseBuildSuperior.version}, build ${releaseBuildSuperior.nativeBuild})`
      : 'Atualização compatível';
    expect(mensagemExibida).toContain('Esta atualização exige instalar o APK mais recente');
  });

  it('deve simular o contador de falhas init_falhas (Item 2)', () => {
    let mockStorage: Record<string, string> = {};

    // 1. Início da primeira tentativa
    let falhas = parseInt(mockStorage['init_falhas'] || '0', 10) + 1;
    mockStorage['init_falhas'] = String(falhas);
    expect(falhas).toBe(1);

    // Se falhar antes de carregar a tela e reiniciar:
    falhas = parseInt(mockStorage['init_falhas'] || '0', 10) + 1;
    mockStorage['init_falhas'] = String(falhas);
    expect(falhas).toBe(2);

    // Se chegar a 2, dispara reset
    let resetChamado = false;
    if (falhas >= 2) {
      resetChamado = true;
      mockStorage['init_falhas'] = '0';
    }
    expect(resetChamado).toBe(true);
    expect(mockStorage['init_falhas']).toBe('0');

    // Inicialização bem-sucedida zera o contador
    mockStorage['init_falhas'] = '1';
    // Após sucesso do banco e primeira tela renderizada:
    mockStorage['init_falhas'] = '0';
    expect(mockStorage['init_falhas']).toBe('0');
  });

  it('deve disparar erro com o nome da etapa ao estourar o timeout (Item 5)', async () => {
    async function comTimeout<T>(promessa: Promise<T>, ms: number, etapaNome: string): Promise<T> {
      let timeoutId: any;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          const err: any = new Error(`Tempo limite esgotado (${ms / 1000}s) na etapa: ${etapaNome}`);
          err.etapa = etapaNome;
          reject(err);
        }, ms);
      });

      try {
        return await Promise.race([promessa, timeoutPromise]);
      } finally {
        clearTimeout(timeoutId);
      }
    }

    const promessaLenta = new Promise((resolve) => setTimeout(resolve, 100));

    await expect(comTimeout(promessaLenta, 20, 'WASM (inicialização do motor SQLite)')).rejects.toThrow(
      'Tempo limite esgotado (0.02s) na etapa: WASM (inicialização do motor SQLite)'
    );

    const promessaRapida = Promise.resolve('ok');
    const res = await comTimeout(promessaRapida, 50, 'Abrir banco de dados');
    expect(res).toBe('ok');
  });

  describe('Checagem Automática de Atualização (Item 8)', () => {
    const criarMockStorage = (dadosIniciais: Record<string, string> = {}) => {
      const store: Record<string, string> = { ...dadosIniciais };
      return {
        getItem: (k: string) => store[k] || null,
        setItem: (k: string, v: string) => {
          store[k] = v;
        },
        dump: () => store,
      };
    };

    it('deve respeitar o intervalo de 24 horas para checagem automática', async () => {
      const agora = 1700000000000;
      let chamadasFetch = 0;
      const mockFetch = async () => {
        chamadasFetch++;
        return {
          ok: true,
          json: async () => ({ version: '1.1.0', url: 'https://example.com/dist.zip' }),
        } as any;
      };

      // 1. Checagem realizada há 12 horas (deve pular)
      const storage12h = criarMockStorage({
        ultima_checagem_atualizacao_auto: String(agora - 12 * 60 * 60 * 1000),
      });
      const res12h = await checarAtualizacaoAuto({
        versaoAtual: '1.0.29',
        storage: storage12h,
        fetchFn: mockFetch,
        agora,
      });
      expect(res12h).toBeNull();
      expect(chamadasFetch).toBe(0);

      // 2. Checagem realizada há 25 horas (deve consultar)
      const storage25h = criarMockStorage({
        ultima_checagem_atualizacao_auto: String(agora - 25 * 60 * 60 * 1000),
      });
      const res25h = await checarAtualizacaoAuto({
        versaoAtual: '1.0.29',
        storage: storage25h,
        fetchFn: mockFetch,
        agora,
      });
      expect(res25h).not.toBeNull();
      expect(res25h?.temAtualizacao).toBe(true);
      expect(res25h?.versao).toBe('1.1.0');
      expect(chamadasFetch).toBe(1);
      // Deve ter salvo o timestamp atual
      expect(storage25h.getItem('ultima_checagem_atualizacao_auto')).toBe(String(agora));
    });

    it('deve consultar na primeira abertura, gerar aviso quando houver versão maior e não checar de novo dentro de 24h', async () => {
      const agora = 1700000000000;
      let chamadasFetch = 0;
      const mockFetch = async () => {
        chamadasFetch++;
        return {
          ok: true,
          json: async () => ({ version: '10.0.47', url: 'https://example.com/dist.zip' }),
        } as any;
      };

      // Primeira abertura (sem registro anterior de ultima_checagem_atualizacao_auto)
      const storage = criarMockStorage();
      const primeira = await checarAtualizacaoAuto({
        versaoAtual: '10.0.46',
        storage,
        fetchFn: mockFetch,
        agora,
      });
      expect(chamadasFetch).toBe(1);
      expect(primeira).not.toBeNull();
      expect(primeira?.temAtualizacao).toBe(true);
      expect(primeira?.versao).toBe('10.0.47');

      // Reabertura 4 horas depois (dentro de 24h: não consulta novamente)
      const segunda = await checarAtualizacaoAuto({
        versaoAtual: '10.0.46',
        storage,
        fetchFn: mockFetch,
        agora: agora + 4 * 60 * 60 * 1000,
      });
      expect(chamadasFetch).toBe(1);
      expect(segunda).toBeNull();
    });

    it('não deve ficar presa em registro antigo após atualização de versão nem em timestamp inválido ou futuro', async () => {
      const agora = 1700000000000;
      let chamadasFetch = 0;
      const mockFetch = async () => {
        chamadasFetch++;
        return {
          ok: true,
          json: async () => ({ version: '10.0.47', url: 'https://example.com/dist.zip' }),
        } as any;
      };

      // Caso 1: App acabou de atualizar para 10.0.46 (consumirConfirmacaoAtualizacao rodou antes na abertura)
      const storagePosUpdate = criarMockStorage({
        versao_instalada_anterior: '10.0.42',
        ultima_checagem_atualizacao_auto: String(agora - 60 * 1000),
      });
      expect(consumirConfirmacaoAtualizacao('10.0.46', storagePosUpdate)).toBe('10.0.46');
      expect(storagePosUpdate.getItem('ultima_checagem_atualizacao_auto')).toBe('0');

      const resPosUpdate = await checarAtualizacaoAuto({
        versaoAtual: '10.0.46',
        storage: storagePosUpdate,
        fetchFn: mockFetch,
        agora,
      });
      expect(chamadasFetch).toBe(1);
      expect(resPosUpdate?.temAtualizacao).toBe(true);

      // Caso 2: Timestamp inválido ou futuro não trava a checagem automática
      const storageFuturo = criarMockStorage({
        ultima_checagem_atualizacao_auto: String(agora + 3600 * 1000),
      });
      const resFuturo = await checarAtualizacaoAuto({
        versaoAtual: '10.0.46',
        storage: storageFuturo,
        fetchFn: mockFetch,
        agora,
      });
      expect(chamadasFetch).toBe(2);
      expect(resFuturo?.temAtualizacao).toBe(true);

      const storageInvalido = criarMockStorage({
        ultima_checagem_atualizacao_auto: 'invalido',
      });
      const resInvalido = await checarAtualizacaoAuto({
        versaoAtual: '10.0.46',
        storage: storageInvalido,
        fetchFn: mockFetch,
        agora,
      });
      expect(chamadasFetch).toBe(3);
      expect(resInvalido?.temAtualizacao).toBe(true);
    });

    it('deve adiar aviso por 24 horas ao selecionar "Depois"', async () => {
      const agora = 1700000000000;
      const storage = criarMockStorage();
      const mockFetch = async () => ({
        ok: true,
        json: async () => ({ version: '1.1.0', url: 'https://example.com/dist.zip' }),
      } as any);

      // Usuário clica em 'Depois' para a versão 1.1.0
      adiarAvisoAtualizacao('1.1.0', storage as any, agora);
      const timestampAdiado = parseInt(storage.getItem('depois_atualizacao_1.1.0') || '0', 10);
      expect(timestampAdiado).toBe(agora + 24 * 60 * 60 * 1000);

      // Consulta 12 horas depois (ainda dentro de 24h: deve suprimir aviso)
      const res12h = await checarAtualizacaoAuto({
        versaoAtual: '1.0.29',
        storage,
        fetchFn: mockFetch,
        agora: agora + 12 * 60 * 60 * 1000,
      });
      expect(res12h).toBeNull();

      // Após 25 horas do adiamento, o bloqueio de "Depois" já expirou
      expect(foiAdiadoRecentemente('1.1.0', storage as any, agora + 25 * 60 * 60 * 1000)).toBe(false);

      // Próxima checagem automática após o intervalo de 24h (agora + 37h): deve alertar normalmente
      const res37h = await checarAtualizacaoAuto({
        versaoAtual: '1.0.29',
        storage,
        fetchFn: mockFetch,
        agora: agora + 37 * 60 * 60 * 1000,
      });
      expect(res37h).not.toBeNull();
      expect(res37h?.temAtualizacao).toBe(true);
      expect(res37h?.versao).toBe('1.1.0');
    });

    it('deve pular imediatamente sem erro quando estiver offline', async () => {
      let chamadasFetch = 0;
      const mockFetch = async () => {
        chamadasFetch++;
        return {} as any;
      };

      const storage = criarMockStorage();
      const resultado = await checarAtualizacaoAuto({
        online: false,
        storage,
        fetchFn: mockFetch,
      });

      expect(resultado).toBeNull();
      expect(chamadasFetch).toBe(0);
    });

    it('deve tratar tempo esgotado (timeout 4s) sem erro', async () => {
      const storage = criarMockStorage();
      const mockFetchTimeout = async () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      };

      const resultado = await checarAtualizacaoAuto({
        storage,
        fetchFn: mockFetchTimeout,
      });

      expect(resultado).toBeNull();
    });

    it('deve sinalizar exigeNovoApk quando nativeBuild for superior, sem oferecer download', async () => {
      const storage = criarMockStorage();
      const mockFetch = async () => ({
        ok: true,
        json: async () => ({
          version: '1.2.0',
          url: 'https://example.com/dist.zip',
          nativeBuild: 4,
          size: 4500000,
        }),
      } as any);

      const resultado = await checarAtualizacaoAuto({
        versaoAtual: '1.0.29',
        nativeBuildAtual: 3, // App instalado está no build 3
        storage,
        fetchFn: mockFetch,
        customConn: { type: 'cellular' }, // Teste com dados móveis
      });

      expect(resultado).not.toBeNull();
      expect(resultado?.temAtualizacao).toBe(true);
      expect(resultado?.exigeNovoApk).toBe(true);
      expect(resultado?.isDadosMoveis).toBe(true);
      expect(resultado?.tamanhoFormatado).toBe('4.3 MB');
    });

    it('deve limpar o intervalo de checagem com limparIntervaloChecagem', () => {
      const storage = criarMockStorage({
        ultima_checagem_atualizacao_auto: '1700000000000',
      });
      limparIntervaloChecagem(storage as any);
      expect(storage.getItem('ultima_checagem_atualizacao_auto')).toBe('0');
    });

    it('deve suprimir aviso apenas se a versão falha for a mesma da nova versão', async () => {
      const agora = 1700000000000;
      const mockFetch = async () => ({
        ok: true,
        json: async () => ({ version: '1.0.30', url: 'https://example.com/dist.zip' }),
      } as any);

      // 1. Falha registrada especificamente para a versão 1.0.30 -> deve suprimir
      const storageMesmaFalha = criarMockStorage({
        versao_atualizacao_falha: '1.0.30',
        ultima_checagem_atualizacao_auto: '0',
      });
      const resFalha = await checarAtualizacaoAuto({
        versaoAtual: '1.0.29',
        storage: storageMesmaFalha,
        fetchFn: mockFetch,
        agora,
      });
      expect(resFalha).toBeNull();

      // 2. Falha registrada para uma versão antiga 1.0.28, mas agora há a 1.0.30 -> deve alertar!
      const storageOutraFalha = criarMockStorage({
        versao_atualizacao_falha: '1.0.28',
        ultima_checagem_atualizacao_auto: '0',
      });
      const resOutra = await checarAtualizacaoAuto({
        versaoAtual: '1.0.29',
        storage: storageOutraFalha,
        fetchFn: mockFetch,
        agora,
      });
      expect(resOutra).not.toBeNull();
      expect(resOutra?.temAtualizacao).toBe(true);
      expect(resOutra?.versao).toBe('1.0.30');
    });
  });
});

describe('Experiência de Atualização (aviso, progresso, erro e confirmação)', () => {
  const criarMockStorage = (dadosIniciais: Record<string, string> = {}) => {
    const store: Record<string, string> = { ...dadosIniciais };
    return {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      dump: () => store,
    };
  };

  it('deve confirmar a versão nova uma única vez após atualização aplicada', () => {
    const storage = criarMockStorage({ versao_instalada_anterior: '1.0.10' });

    // Registra atualização aplicada antes do reinício
    registrarAtualizacaoAplicada('v1.0.11', storage);

    // Ao abrir na nova versão, exibe confirmação e consome a flag
    expect(consumirConfirmacaoAtualizacao('1.0.11', storage)).toBe('1.0.11');
    // Na abertura seguinte, não repete o aviso
    expect(consumirConfirmacaoAtualizacao('1.0.11', storage)).toBeNull();
  });

  it('não deve exibir confirmação de atualização na primeira instalação do app', () => {
    const storage = criarMockStorage();
    expect(consumirConfirmacaoAtualizacao('1.0.11', storage)).toBeNull();
    expect(storage.getItem('versao_instalada_anterior')).toBe('1.0.11');
  });

  it('deve detectar atualização mesmo quando só versao_instalada_anterior era menor', () => {
    const storage = criarMockStorage({ versao_instalada_anterior: '1.0.9' });
    expect(consumirConfirmacaoAtualizacao('1.0.10', storage)).toBe('1.0.10');
    expect(consumirConfirmacaoAtualizacao('1.0.10', storage)).toBeNull();
  });

  it('deve resumir notas da versão de forma curta e legível', () => {
    expect(resumirNotasVersao('')).toBe('');
    expect(resumirNotasVersao('- Melhorias no visual\n- Correção de bugs')).toBe(
      'Melhorias no visual • Correção de bugs'
    );
    const textoLongo = 'A'.repeat(150);
    const resumo = resumirNotasVersao(textoLongo, 60);
    expect(resumo.length).toBeLessThanOrEqual(60);
    expect(resumo.endsWith('…')).toBe(true);
  });

  it('deve manter o endereço oficial de consulta sem alterações', () => {
    expect(URL_VERSION_JSON).toBe('https://site3facil-a11y.github.io/Em-dia/version.json');
  });

  it('deve manter o aviso inicial com título, versão, resumo e botões Atualizar agora e Depois', () => {
    const banner = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/BannerAtualizacaoDiscreta.tsx'),
      'utf-8'
    );
    expect(banner).toContain('Atualização disponível');
    expect(banner).toContain('Atualizar agora');
    expect(banner).toContain('Depois');
    expect(banner).toContain('resumirNotasVersao');
    expect(banner).toContain('Ver download');
    expect(banner).toContain('instalada por fora');
  });

  it('deve manter o modal com progresso contínuo, bloqueio de fechamento, erro simples e Tentar de novo', () => {
    const modal = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ModalAtualizacao.tsx'),
      'utf-8'
    );
    expect(modal).toContain('Atualização disponível');
    expect(modal).toContain('Atualizar agora');
    expect(modal).toContain('Depois');
    expect(modal).toContain('Tentar de novo');
    expect(modal).toContain('Seus dados continuam salvos com segurança');
    expect(modal).toContain('Aguarde a atualização terminar');
    expect(modal).toContain('beforeunload');
    expect(modal).toContain('removerBloqueioNavegacao');
    expect(modal).toContain('permitirNavegacaoAtualizacaoRef');
    expect(modal).toContain('Baixar nova versão');
    expect(modal).toContain('Ver detalhes técnicos');

    // Aplicar ou concluir atualização nunca deve bloquear a navegação com diálogo do navegador
    expect(deveBloquearNavegacaoAtualizacao('pronto_download')).toBe(false);
    expect(deveBloquearNavegacaoAtualizacao('baixando')).toBe(true);
    expect(deveBloquearNavegacaoAtualizacao('baixando', true)).toBe(false);
    expect(deveBloquearNavegacaoAtualizacao('aplicando')).toBe(false);
    expect(deveBloquearNavegacaoAtualizacao('concluido')).toBe(false);
  });

  it('deve manter Ajustes com versão atual e botão Verificar atualização respondendo certo nos dois casos', () => {
    const config = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ConfiguracoesView.tsx'),
      'utf-8'
    );
    expect(config).toContain('Versão {__APP_VERSION__}');
    expect(config).toContain('Verificar atualização');
    expect(config).toContain('Você já está na versão mais recente');
    expect(config).toContain('setModalAtualizacaoAberto(true)');
    expect(config).toContain('onAdiarAtualizacao');
  });

  it('deve integrar confirmação pós-atualização, checagem automática dedicada e início automático no App.tsx', () => {
    const app = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
    expect(app).toContain('consumirConfirmacaoAtualizacao');
    expect(app).toContain('checagemAutoExecutadaRef');
    expect(app).toContain('Aplicativo atualizado para');
    expect(app).toContain('iniciarAutomaticamente={iniciarAtualizacaoAuto}');
    expect(app).toContain('adiarAvisoAtualizacao');
  });
});
