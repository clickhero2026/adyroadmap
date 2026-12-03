// Testes da conversa de demandas pelo WhatsApp (src/lib/demandas.ts): quem pode mandar, proposta, ajuste, ok e cancelar,
// áudio (transcrição), imagem (vai para a IA e vira anexo), envio automático para o time de agentes e a espera
// de 7 minutos que junta várias mensagens numa proposta só.
// Precisa de um Postgres vazio em TEST_DATABASE_URL; o banco é recriado do zero. A IA é trocada por funções conhecidas.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { runMigrations } from "../scripts/migrate.mjs";

// Começo de um JPG de verdade (o painel confere os primeiros bytes do anexo).
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const imagem = (texto = "") => ({ texto, arquivo: { tipo: "imagem", mime: "image/jpeg", base64: JPG.toString("base64") } });
const audio = { arquivo: { tipo: "audio", mime: "audio/ogg; codecs=opus", base64: Buffer.from("OggS-falso").toString("base64") } };

const url = process.env.TEST_DATABASE_URL;
const GRUPO = "120363000000000000@g.us";
let sql;
let dm; // src/lib/demandas.ts
let d; // src/lib/dados.ts
let diasUteisDepois, hojeSP; // src/lib/rotulos.ts

before(async () => {
  if (!url) throw new Error("Defina TEST_DATABASE_URL para rodar os testes");
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  await admin.unsafe("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
  await admin.end();
  await runMigrations(url);
  process.env.DATABASE_URL = url;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  dm = await import("../src/lib/demandas.ts");
  d = await import("../src/lib/dados.ts");
  ({ diasUteisDepois, hojeSP } = await import("../src/lib/rotulos.ts"));
  sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql`INSERT INTO areas (id, nome, ordem) VALUES (1, 'Agenda', 1), (2, 'Geral', 2)`;
  await sql`INSERT INTO objetivos (id, nome, area_id) VALUES (1, 'Calendário de posts', 1), (2, 'Entrada', 2)`;
  await sql`UPDATE whatsapp SET grupos = ${sql.json([{ id: GRUPO, nome: "📥 Demandas ady" }, { id: "outro@g.us", nome: "Diretores" }])} WHERE id = 1`;
});

after(async () => {
  await sql?.end();
  await globalThis.__sql?.end();
});

beforeEach(async () => {
  dm.usarLeitor(dm.leitorSimples);
  dm.usarTranscritor(null);
  // Nos testes antigos cada mensagem é juntada na hora (sem espera); os testes da espera ligam os tempos de verdade.
  dm.usarEspera(SEM_ESPERA);
  await sql`DELETE FROM demandas`;
  await sql`DELETE FROM demanda_mensagens`;
  await dm.salvarConfigDemandas({ grupo_id: GRUPO, ativo: true, numeros: "+55 (11) 98888-7777" });
});

const SEM_ESPERA = { primeira: 0, silencio: 0, maximo: 0, desiste: 0 };
const receber = (texto, extra = {}) =>
  dm.receberMensagem({ grupoId: GRUPO, texto, autor: "Rafael", numero: "5511999990000", deMim: true, ...extra });
/** Manda a mensagem e, se ela foi guardada, já roda a rodada que junta (sem espera nestes testes). */
const msg = async (texto, extra = {}) => {
  const r = await receber(texto, extra);
  return r.guardada ? dm.processarGuardadas() : r;
};
/** Faz as mensagens guardadas parecerem mais antigas (em minutos). */
const envelhecer = (min, quais = sql`true`) =>
  sql`UPDATE demanda_mensagens SET recebida_em = recebida_em - make_interval(mins => ${min}) WHERE ${quais}`;
const pendentes = async () => (await sql`SELECT count(*)::int AS n FROM demandas WHERE status = 'pendente'`)[0].n;

test("configuração: exige grupo para ligar; números viram só dígitos", async () => {
  await assert.rejects(dm.salvarConfigDemandas({ grupo_id: "", ativo: true, numeros: "" }), /grupo/);
  await assert.rejects(dm.salvarConfigDemandas({ grupo_id: "inventado@g.us", ativo: true, numeros: "" }), /grupo/);
  await dm.salvarConfigDemandas({ grupo_id: GRUPO, ativo: true, numeros: "+55 11 98888-7777\n123\n5511988887777" });
  const c = await dm.configDemandas();
  assert.deepEqual(c.numeros, ["5511988887777"]);
  assert.equal(c.grupo_nome, "📥 Demandas ady");
});

test("ignora outro grupo, desligado, número não liberado e mensagem do próprio robô", async () => {
  assert.equal((await msg("bug no calendário", { grupoId: "outro@g.us" })).resposta, null);
  assert.equal((await msg("bug no calendário", { deMim: false, numero: "5511900000000" })).resposta, null);
  assert.equal((await msg("🤖 *Nova tarefa*")).resposta, null);
  await dm.salvarConfigDemandas({ grupo_id: GRUPO, ativo: false, numeros: "" });
  assert.equal((await msg("bug no calendário")).resposta, null);
  assert.equal(await pendentes(), 0);
  // Número liberado pode mandar.
  await dm.salvarConfigDemandas({ grupo_id: GRUPO, ativo: true, numeros: "5511988887777" });
  assert.match((await msg("bug no calendário", { deMim: false, numero: "5511988887777" })).resposta, /Nova tarefa/);
});

test("objetivo em aberto: robô pergunta, ok não cria até definir; com objetivo, ok cria a tarefa", async () => {
  const r = await msg("Bug: o calendário não salva post agendado no domingo");
  assert.ok(r.demandaId);
  assert.match(r.resposta, /\*o calendário não salva post agendado no domingo\*/);
  assert.match(r.resposta, /Bug · tamanho M/);
  assert.match(r.resposta, /ainda não sei/);
  assert.equal(await pendentes(), 1);
  assert.match((await msg("ok")).resposta, /em qual área ou objetivo/);
  assert.equal(await pendentes(), 1, "sem objetivo continua esperando");

  // Rafael responde a área; a IA (aqui simulada) acerta o objetivo.
  dm.usarLeitor(async (e) => ({ ...e.aberta.proposta, acao: "ajuste", objetivo_id: 2 }));
  const aj = await msg("é no geral");
  assert.equal(aj.demandaId, r.demandaId);
  assert.match(aj.resposta, /Objetivo: Entrada \(Geral\)/);

  const ok = await msg("OK!");
  assert.match(ok.resposta, /✅ Criada no quadro/);
  const [dem] = await sql`SELECT status, tarefa_id FROM demandas WHERE id = ${r.demandaId}`;
  assert.equal(dem.status, "criada");
  const t = await d.buscarTarefa(dem.tarefa_id);
  assert.equal(t.objetivo_id, 2);
  assert.equal(t.peso, 2);
  assert.match(t.descricao, /\*\*Tipo:\*\* Bug/);
  // Vai direto para o time de agentes, com prazo padrão pelo tamanho (M = 2 dias úteis, escala dos agentes).
  assert.equal(t.etapa_agente, "na_fila");
  assert.equal(t.prazo, diasUteisDepois(hojeSP(), 2));
  assert.match(ok.resposta, /Mandei para o time de agentes/);
  const eventos = await d.listarEventos(t.id);
  assert.deepEqual(eventos.map((e) => e.tipo), ["registro", "envio"]);
  assert.match(eventos[0].texto, /Pedido recebido pelo WhatsApp/);
  assert.match(ok.resposta, new RegExp(`/app/tarefas/${t.id}`));

  // Segundo ok não cria de novo.
  assert.match((await msg("ok")).resposta, /Não tem pedido esperando/);
});

test("com IA: escolhe objetivo, ajusta pela conversa e cancela", async () => {
  const chamadas = [];
  dm.usarLeitor(async (e) => {
    chamadas.push(e);
    if (e.aberta) return { ...e.aberta.proposta, acao: "ajuste", peso: 3 };
    return { acao: "nova", titulo: "Corrigir agendamento no domingo", tipo: "bug", objetivo_id: 1, peso: 1, descricao: "Pronto quando: salva." };
  });
  const r = await msg("o calendário não salva no domingo");
  assert.match(r.resposta, /Objetivo: Calendário de posts \(Agenda\)/);
  assert.ok(chamadas[0].objetivos.some((o) => o.nome === "Calendário de posts"));
  assert.equal(chamadas[0].aberta, null);
  await dm.marcarMensagemDaDemanda(r.demandaId, "MSG1");

  const a = await msg("na verdade é grande");
  assert.equal(a.demandaId, r.demandaId, "ajuste mexe no mesmo pedido");
  assert.match(a.resposta, /Tarefa ajustada/);
  assert.match(a.resposta, /tamanho G/);
  const [dem] = await sql`SELECT pedido, msg_id FROM demandas WHERE id = ${r.demandaId}`;
  assert.match(dem.pedido, /na verdade é grande/);
  assert.equal(dem.msg_id, null, "a proposta antiga deixa de valer para citação");

  assert.match((await msg("cancelar")).resposta, /Descartado/);
  assert.equal(await pendentes(), 0);
});

test("IA com resposta ruim: objetivo inexistente fica em aberto e campos faltando são preenchidos", async () => {
  dm.usarLeitor(async () => ({ acao: "nova", objetivo_id: 999, peso: 7, tipo: "x" }));
  const r = await msg("trocar a cor do botão de publicar");
  assert.match(r.resposta, /ainda não sei/);
  assert.match(r.resposta, /Ajuste · tamanho M/);
  assert.match(r.resposta, /trocar a cor do botão de publicar/);
});

test("IA fora do ar ou sem chave: avisa e não guarda nada", async () => {
  dm.usarLeitor(async () => {
    throw new Error("timeout");
  });
  const original = console.error;
  console.error = () => {};
  try {
    const r = await msg("nova função: exportar relatório em PDF");
    assert.match(r.resposta, /não respondeu/);
    assert.equal(await pendentes(), 0);
  } finally {
    console.error = original;
  }
  dm.usarLeitor(null);
  assert.match((await msg("outro pedido")).resposta, /não está configurada/);
  assert.equal(await pendentes(), 0);
});

test("dois pedidos: ok citando confirma o certo", async () => {
  // Simula a IA: "bug ..." é pedido novo (no objetivo 1); o resto é ajuste do pedido em aberto.
  dm.usarLeitor(async (e) =>
    e.texto.startsWith("bug") ? { ...(await dm.leitorSimples({ ...e, aberta: null })), objetivo_id: 1 } : dm.leitorSimples(e),
  );
  const a = await msg("bug A");
  await dm.marcarMensagemDaDemanda(a.demandaId, "MSG-A");
  const b = await msg("bug B"); // sem IA, mensagem nova sem citar é pedido novo
  await dm.marcarMensagemDaDemanda(b.demandaId, "MSG-B");
  assert.notEqual(a.demandaId, b.demandaId);

  const ok = await msg("ok", { citadaId: "MSG-A" });
  assert.match(ok.resposta, /bug A/);
  assert.match(ok.resposta, /Ainda tem 1 pedido esperando/);
  const [x] = await sql`SELECT status FROM demandas WHERE id = ${b.demandaId}`;
  assert.equal(x.status, "pendente");

  // Ajuste citando um pedido mexe nele, mesmo sem IA.
  const aj = await msg("é na tela de agenda", { citadaId: "MSG-B" });
  assert.equal(aj.demandaId, b.demandaId);
  assert.match(aj.resposta, /Ajuste: é na tela de agenda/);
});

test("mídia que não deu para baixar ou que não é lida, e ajuda", async () => {
  assert.match((await msg("", { midia: "audio" })).resposta, /baixar o áudio/);
  assert.match((await msg("", { midia: "imagem" })).resposta, /baixar a imagem/);
  assert.match((await msg("", { midia: "outra" })).resposta, /vídeo, figurinha/);
  assert.equal((await msg("")).resposta, null);
  assert.match((await msg("ajuda")).resposta, /Como mandar uma demanda/);
});

test("número liberado bate com ou sem 55 e com ou sem o 9 do celular", async () => {
  await dm.salvarConfigDemandas({ grupo_id: GRUPO, ativo: true, numeros: "11 98888-7777\n+55 21 3333-4444" });
  const de = (numero) => msg("bug no calendário", { deMim: false, numero });
  const aviso = console.warn;
  const avisos = [];
  console.warn = (t) => avisos.push(t);
  try {
    assert.match((await de("5511988887777")).resposta, /Nova tarefa/, "como foi digitado, com 55");
    assert.match((await de("551188887777")).resposta, /Nova tarefa/, "WhatsApp antigo, sem o 9");
    assert.match((await de("552133334444")).resposta, /Nova tarefa/, "fixo");
    assert.equal((await de("5511977776666")).resposta, null, "outro número");
    assert.equal((await de("")).resposta, null, "sem número");
  } finally {
    console.warn = aviso;
  }
  assert.match(avisos[0], /não liberado: 5511977776666/);
  assert.equal(dm.chaveNumero("+55 (11) 98888-7777"), dm.chaveNumero("551188887777"));
  assert.notEqual(dm.chaveNumero("5511988887777"), dm.chaveNumero("5521988887777"));
});

test("tipo por palavras", () => {
  assert.equal(dm.tipoPorPalavras("Não funciona o login"), "bug");
  assert.equal(dm.tipoPorPalavras("mudar o texto do botão"), "ajuste");
  assert.equal(dm.tipoPorPalavras("exportar relatório"), "funcao");
});

test("OpenRouter: com a chave, manda o pedido no formato da OpenAI e lê a resposta da tool", async () => {
  const fetchOriginal = globalThis.fetch;
  let pedido;
  globalThis.fetch = async (url, init) => {
    pedido = { url, corpo: JSON.parse(init.body), auth: init.headers.authorization };
    const args = { acao: "nova", titulo: "Exportar relatório em PDF", tipo: "funcao", objetivo_id: 1, peso: 2, descricao: "Pronto quando: baixa o PDF." };
    return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: "proposta", arguments: JSON.stringify(args) } }] } }] }));
  };
  dm.usarLeitor(null);
  process.env.OPENROUTER_API_KEY = "chave-teste";
  process.env.ANTHROPIC_API_KEY = "outra";
  try {
    assert.equal(dm.iaConfigurada(), "openrouter");
    const r = await msg("quero exportar o relatório em pdf");
    assert.equal(pedido.url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(pedido.auth, "Bearer chave-teste");
    assert.equal(pedido.corpo.model, "anthropic/claude-haiku-4.5");
    assert.equal(pedido.corpo.tool_choice.function.name, "proposta");
    assert.match(pedido.corpo.messages[0].content, /Calendário de posts/);
    assert.match(r.resposta, /\*Exportar relatório em PDF\*/);
    assert.match(r.resposta, /Objetivo: Calendário de posts/);
  } finally {
    globalThis.fetch = fetchOriginal;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test("áudio: transcreve, mostra o que ouviu e o ok falado confirma", async () => {
  assert.match((await msg("", audio)).resposta, /transcrição de áudio não está configurada/);
  const ouvidos = [];
  dm.usarTranscritor(async (buf, mime) => {
    ouvidos.push(mime);
    return ouvidos.length === 1 ? "é, o calendário não tá salvando post no domingo, bug" : "Ok.";
  });
  const chamadas = [];
  dm.usarLeitor(async (e) => {
    chamadas.push(e);
    return { ...(await dm.leitorSimples(e)), objetivo_id: 1 };
  });
  const r = await msg("", audio);
  assert.equal(ouvidos[0], "audio/ogg; codecs=opus");
  assert.match(r.resposta, /🎤 _Ouvi:_ "é, o calendário não tá salvando/);
  assert.match(r.resposta, /Bug · tamanho M/);
  assert.equal(chamadas[0].deAudio, true);
  const [dem] = await sql`SELECT pedido FROM demandas WHERE id = ${r.demandaId}`;
  assert.match(dem.pedido, /^Rafael \(áudio\): é, o calendário/);

  const ok = await msg("", audio);
  assert.match(ok.resposta, /✅ Criada no quadro/);
  assert.equal(chamadas.length, 1, "ok falado é comando, não vai para a IA");

  // Transcrição fora do ar: avisa e não guarda nada.
  dm.usarTranscritor(async () => {
    throw new Error("timeout");
  });
  const original = console.error;
  console.error = () => {};
  try {
    assert.match((await msg("", audio)).resposta, /Não consegui ouvir o áudio/);
  } finally {
    console.error = original;
  }
  assert.equal(await pendentes(), 0);
});

test("imagem: vai para a IA, fica guardada e vira anexo da tarefa no ok", async () => {
  const chamadas = [];
  dm.usarLeitor(async (e) => {
    chamadas.push(e);
    if (e.aberta) return { ...e.aberta.proposta, acao: "ajuste", descricao: `${e.aberta.proposta.descricao} Print: tela de erro.` };
    return { acao: "nova", titulo: "Corrigir erro ao publicar", tipo: "bug", objetivo_id: 1, peso: 1, prazo: "2099-01-10", descricao: "A tela mostra erro 500." };
  });
  // Print sem legenda já vira pedido.
  const r = await msg("", imagem());
  assert.equal(chamadas[0].imagens.length, 1);
  assert.equal(chamadas[0].imagens[0].mime, "image/jpeg");
  assert.match(r.resposta, /\*Corrigir erro ao publicar\*/);
  assert.match(r.resposta, /Prazo: 10\/01\/2099\n/);
  // Segundo print com legenda: ajuste do mesmo pedido, imagem também guardada.
  const aj = await msg("e aqui o outro print", imagem("e aqui o outro print"));
  assert.equal(aj.demandaId, r.demandaId);
  const arqs = await sql`SELECT nome, tipo FROM demanda_arquivos WHERE demanda_id = ${r.demandaId} ORDER BY id`;
  assert.deepEqual(arqs.map((a) => a.nome), [`whatsapp-${r.demandaId}-1.jpg`, `whatsapp-${r.demandaId}-2.jpg`]);
  const [dem0] = await sql`SELECT pedido FROM demandas WHERE id = ${r.demandaId}`;
  assert.match(dem0.pedido, /Rafael \(imagem\): \[imagem sem texto\]/);

  // "ok" na legenda de uma imagem não é comando.
  const ok = await msg("ok");
  assert.match(ok.resposta, /2 imagens anexadas/);
  const [dem] = await sql`SELECT tarefa_id FROM demandas WHERE id = ${r.demandaId}`;
  const t = await d.buscarTarefa(dem.tarefa_id);
  assert.equal(t.prazo, "2099-01-10", "prazo dito na conversa vale");
  assert.equal(t.etapa_agente, "na_fila");
  const anexos = await d.listarAnexos(t.id);
  assert.equal(anexos.length, 2);
  assert.equal(anexos[0].tipo, "image/jpeg");
  assert.equal(anexos[0].evento_id, null, "no bloco Anexos da tarefa, não escondido no histórico");
  assert.equal((await sql`SELECT count(*)::int AS n FROM demanda_arquivos`)[0].n, 0, "depois de anexar, sai da área de espera");

  // Imagem que não é imagem de verdade.
  assert.match((await msg("", { arquivo: { tipo: "imagem", mime: "video/mp4", base64: "AAAA" } })).resposta, /Não consegui abrir/);
});

test("cancelar apaga as imagens guardadas do pedido", async () => {
  dm.usarLeitor(async (e) => ({ ...(await dm.leitorSimples(e)), objetivo_id: 1 }));
  await msg("", imagem());
  assert.equal((await sql`SELECT count(*)::int AS n FROM demanda_arquivos`)[0].n, 1);
  assert.match((await msg("cancelar")).resposta, /Descartado: _Ver imagem anexada_/);
  assert.equal((await sql`SELECT count(*)::int AS n FROM demanda_arquivos`)[0].n, 0);
});

test("OpenRouter: imagem vai no formato image_url e áudio pela rota de transcrição", async () => {
  const fetchOriginal = globalThis.fetch;
  const pedidos = [];
  globalThis.fetch = async (url, init) => {
    pedidos.push({ url, corpo: JSON.parse(init.body) });
    if (String(url).endsWith("/audio/transcriptions")) return new Response(JSON.stringify({ text: "bug no login" }));
    const args = { acao: "nova", titulo: "Corrigir login", tipo: "bug", objetivo_id: 1, peso: 1, prazo: "", descricao: "x" };
    return new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { arguments: JSON.stringify(args) } }] } }] }));
  };
  dm.usarLeitor(null);
  process.env.OPENROUTER_API_KEY = "chave-teste";
  try {
    assert.equal(dm.transcricaoConfigurada(), "openrouter");
    await msg("olha isso", imagem("olha isso"));
    const conteudo = pedidos[0].corpo.messages[0].content;
    assert.equal(conteudo[0].type, "image_url");
    assert.match(conteudo[0].image_url.url, /^data:image\/jpeg;base64,\/9j\//);
    assert.match(conteudo[1].text, /veio com imagem/);

    const r = await msg("", audio);
    const tr = pedidos[1];
    assert.equal(tr.url, "https://openrouter.ai/api/v1/audio/transcriptions");
    assert.equal(tr.corpo.model, "openai/whisper-1");
    assert.equal(tr.corpo.input_audio.format, "ogg");
    assert.equal(tr.corpo.language, "pt");
    assert.match(pedidos[2].corpo.messages[0].content, /transcrição automática de um áudio/);
    assert.match(r.resposta, /Ouvi:_ "bug no login"/);
  } finally {
    globalThis.fetch = fetchOriginal;
    delete process.env.OPENROUTER_API_KEY;
  }
});

test("formato do áudio pelo tipo", () => {
  assert.equal(dm.formatoAudio("audio/ogg; codecs=opus"), "ogg");
  assert.equal(dm.formatoAudio("audio/mp4"), "m4a");
  assert.equal(dm.formatoAudio("audio/mpeg"), "mp3");
});

test("espera: guarda as mensagens e junta tudo numa proposta só depois de 7 minutos", async () => {
  dm.usarEspera();
  dm.usarTranscritor(async () => "e quando clica em publicar aparece erro");
  const chamadas = [];
  dm.usarLeitor(async (e) => {
    chamadas.push(e);
    return { acao: "nova", titulo: "Corrigir erro ao publicar post", tipo: "bug", objetivo_id: 1, peso: 2, descricao: "Tudo junto." };
  });
  const a = await receber("o calendário está com problema", { mensagemId: "W1" });
  assert.equal(a.resposta, null);
  assert.equal(a.guardada, true);
  assert.equal(a.reagir, "👀", "só a primeira ganha reação");
  const b = await receber("", { ...audio, mensagemId: "W2", autor: "Jean" });
  assert.equal(b.resposta, null);
  assert.equal(b.reagir, undefined);
  await receber("", { ...imagem(), mensagemId: "W3" });
  assert.equal(chamadas.length, 0, "a IA ainda não leu nada");

  assert.equal((await dm.processarGuardadas()).resposta, null, "antes de 7 minutos não responde");
  await envelhecer(6);
  assert.equal((await dm.processarGuardadas()).resposta, null, "6 minutos ainda não");
  await envelhecer(2);
  const r = await dm.processarGuardadas();
  assert.equal(chamadas.length, 1, "uma leitura só para as três mensagens");
  assert.match(chamadas[0].texto, /Rafael: o calendário está com problema\nJean: e quando clica em publicar aparece erro/);
  assert.equal(chamadas[0].imagens.length, 1);
  assert.equal(chamadas[0].deAudio, true);
  assert.match(r.resposta, /Nova tarefa\* \(juntei 3 mensagens\)/);
  assert.match(r.resposta, /🎤 _Ouvi:_ "e quando clica/);
  assert.equal(r.citar, "W3", "responde citando a última mensagem do pedido");
  const [dem] = await sql`SELECT pedido FROM demandas WHERE id = ${r.demandaId}`;
  assert.equal(dem.pedido, "Rafael: o calendário está com problema\nJean (áudio): e quando clica em publicar aparece erro\nRafael (imagem): [imagem sem texto]");
  assert.equal((await sql`SELECT count(*)::int AS n FROM demanda_arquivos WHERE demanda_id = ${r.demandaId}`)[0].n, 1);
  assert.equal((await sql`SELECT count(*)::int AS n FROM demanda_mensagens`)[0].n, 0);
  assert.equal((await dm.processarGuardadas()).resposta, null, "nada mais para juntar");
});

test("espera: com mensagens chegando, espera 1 minuto de silêncio (até 12 minutos)", async () => {
  dm.usarEspera();
  dm.usarLeitor(async (e) => ({ ...(await dm.leitorSimples(e)), objetivo_id: 1 }));
  await receber("bug no calendário");
  await envelhecer(8);
  await receber("mais um detalhe");
  assert.equal((await dm.processarGuardadas()).resposta, null, "última mensagem acabou de chegar");
  await envelhecer(2, sql`texto = 'mais um detalhe'`);
  assert.match((await dm.processarGuardadas()).resposta, /juntei 2 mensagens/);

  await receber("outro bug");
  await envelhecer(13);
  await receber("ainda falando");
  assert.match((await dm.processarGuardadas()).resposta, /juntei 2 mensagens/, "passou de 12 minutos: responde mesmo assim");
});

test("espera: pronto junta na hora; ok com ajuste guardado já cria; cancelar descarta só o guardado", async () => {
  dm.usarEspera();
  dm.usarLeitor(async (e) => {
    if (e.aberta) return { ...e.aberta.proposta, acao: "ajuste", peso: 3 };
    return { acao: "nova", titulo: "Corrigir calendário", tipo: "bug", objetivo_id: 1, peso: 1, descricao: "x" };
  });
  assert.match((await receber("pronto")).resposta, /Não tem mensagem esperando/);
  await receber("o calendário não salva");
  const p = await receber("pronto");
  assert.match(p.resposta, /\*Corrigir calendário\*/);
  assert.ok(p.demandaId);

  // Ajuste guardado + ok: cria já com o ajuste, sem mais uma proposta no grupo.
  await receber("na verdade é grande");
  const ok = await receber("ok");
  assert.match(ok.resposta, /✅ Criada no quadro: \*Corrigir calendário\*/);
  const [dem] = await sql`SELECT tarefa_id, pedido FROM demandas WHERE id = ${p.demandaId}`;
  assert.match(dem.pedido, /na verdade é grande/);
  assert.equal((await d.buscarTarefa(dem.tarefa_id)).peso, 3);

  await receber("outro pedido qualquer");
  await receber("e mais isso");
  assert.match((await receber("cancelar")).resposta, /Descartei as 2 mensagens/);
  assert.equal((await sql`SELECT count(*)::int AS n FROM demanda_mensagens`)[0].n, 0);
  assert.equal(await pendentes(), 0);
});

test("espera: IA fora do ar tenta de novo e só desiste depois de 30 minutos", async () => {
  dm.usarEspera();
  dm.usarLeitor(async () => {
    throw new Error("timeout");
  });
  const original = console.error;
  console.error = () => {};
  try {
    await receber("bug no login", { mensagemId: "W9" });
    await envelhecer(8);
    assert.equal((await dm.processarGuardadas()).resposta, null, "fica guardado para tentar de novo");
    assert.equal((await sql`SELECT count(*)::int AS n FROM demanda_mensagens`)[0].n, 1);
    await envelhecer(25);
    const r = await dm.processarGuardadas();
    assert.match(r.resposta, /não respondeu/);
    assert.equal(r.citar, "W9");
    assert.equal((await sql`SELECT count(*)::int AS n FROM demanda_mensagens`)[0].n, 0);
  } finally {
    console.error = original;
  }
});
