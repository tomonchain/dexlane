import type { Messages } from "./fr";

/** Textes des e-mails en portugais (#225), de la forme de fr.ts. */
export const pt: Messages = {
  common: {
    brand: "Dexlane",
    signatureTeam: "A equipe Dexlane",
    buttonFallback: "O botão não funciona? Copie este link e cole no seu navegador:",
    footerMandatory: "E-mail de serviço ligado à sua conta Dexlane. Você o recebe mesmo que tenha cancelado a inscrição nos outros e-mails.",
    footerService: "E-mail de serviço enviado pela Dexlane.",
    unsubscribe: "Cancelar a inscrição neste tipo de e-mail",
    manage: "Gerenciar minhas notificações",
    and: "e",
    more: "e mais {n}",
  },

  categories: {
    security: { label: "Conta e segurança", explanation: "Confirmação de endereço, senha, acessos incomuns: para proteger sua conta." },
    billing: { label: "Cobrança", explanation: "Pagamentos, plano, cancelamento e renovação: a lei e o seu plano dependem disso." },
    legal: { label: "Termos e dados", explanation: "Mudanças nos termos ou nos preços, exclusão e exportação dos seus dados." },
    ebay: { label: "Conexão com o eBay", explanation: "Quando a Dexlane perde o acesso à sua conta do eBay, seus anúncios deixam de ser sincronizados." },
    operations: { label: "Funcionamento", explanation: "Cota do mês, publicações que falharam, importação concluída." },
    product: { label: "Primeiros passos e resumos", explanation: "Os dois lembretes de primeiros passos, o resumo do mês e do ano." },
    digest: { label: "Pedidos a preparar", explanation: "Todas as manhãs às 8h, a lista de pedidos a preparar, se houver." },
    marketing: { label: "Novidades da Dexlane", explanation: "No máximo um e-mail por mês, somente se você pediu." },
    service: { label: "Serviço", explanation: "" },
  },

  /** La case de l'inscription et des réglages ; son texte exact est gardé avec le consentement. */
  marketingConsent: "Quero receber as novidades da Dexlane (no máximo um e-mail por mês).",

  // ───────────────────────── Sécurité ─────────────────────────

  verify_email: {
    subject: "Confirme seu endereço de e-mail",
    text: "Boas-vindas à Dexlane! Confirme seu endereço para ativar sua conta. Este link é válido por 24 horas. Se você não criou uma conta, ignore esta mensagem.",
    button: "Confirmar meu endereço",
  },
  password_reset: {
    subject: "Redefina sua senha",
    text: "Você pediu para redefinir sua senha. Este link é válido por 30 minutos e funciona uma única vez. Não foi você? Ignore esta mensagem: sua senha não muda.",
    button: "Escolher uma nova senha",
  },
  password_changed: {
    subject: "Sua senha foi alterada",
    text: "A senha da sua conta Dexlane foi alterada em {date} às {heure}. Se não foi você, redefina-a agora mesmo e escreva para nós respondendo a este e-mail.",
    button: "Redefinir minha senha",
  },
  email_change_old: {
    subject: "O endereço de e-mail da sua conta foi alterado",
    text: "O endereço da sua conta Dexlane vai passar a ser {nouvelle_adresse_masquee}. Se não foi você, bloqueie essa alteração com o botão abaixo. Ele é válido por 7 dias.",
    button: "Não fui eu",
  },
  email_change_new: {
    subject: "Confirme seu novo endereço de e-mail",
    text: "Confirme este endereço para usá-lo na sua conta Dexlane. Este link é válido por 24 horas.",
    button: "Confirmar este endereço",
  },
  two_factor_changed: {
    subjectOn: "Autenticação em duas etapas ativada",
    subjectOff: "Autenticação em duas etapas desativada",
    textOn: "A autenticação em duas etapas da sua conta foi ativada em {date} às {heure}. Se não foi você, redefina sua senha e escreva para nós.",
    textOff: "A autenticação em duas etapas da sua conta foi desativada em {date} às {heure}. Se não foi você, redefina sua senha e escreva para nós.",
  },
  new_device_login: {
    subject: "Novo acesso à sua conta",
    text: "Acesso em {date} às {heure} a partir de {navigateur} em {systeme}, {pays}. Se foi você, não precisa fazer nada. Caso contrário, altere sua senha agora mesmo.",
    button: "Alterar minha senha",
    unknownBrowser: "um navegador desconhecido",
    unknownSystem: "um sistema desconhecido",
    unknownCountry: "país desconhecido",
  },
  support_access: {
    subject: "O suporte consultou sua conta",
    text: "Em {date} às {heure}, {prenom}, da equipe Dexlane, consultou sua conta somente para leitura a fim de atender ao seu pedido {reference}. Nenhuma alteração foi feita. Ficou com alguma dúvida? Responda a este e-mail.",
  },
  already_registered: {
    subject: "Você já tem uma conta Dexlane",
    text: "Alguém acabou de se cadastrar com este endereço, mas ele já tem uma conta Dexlane. Se foi você, faça login. Esqueceu a senha? Você pode redefini-la na página de login. Se não foi você, ignore esta mensagem: sua conta não mudou.",
    button: "Fazer login",
  },

  // ───────────────────────── Conditions et données ─────────────────────────

  terms_or_price_change: {
    subjectTerms: "Mudanças nos nossos termos de uso",
    subjectPrices: "Mudanças nos nossos preços",
    changes: "O que muda",
    effective: "Data de vigência",
    rightToCancel: "Se você não concordar, pode cancelar sem custo antes dessa data.",
  },
  account_deletion_requested: {
    subject: "Pedido de exclusão da sua conta",
    text: "Sua conta Dexlane será excluída em {date_suppression}. Até lá, você pode cancelar. A exclusão remove o acesso da Dexlane à sua conta do eBay e apaga seus dados. Seus anúncios que já estão no ar continuam no eBay. As notas fiscais são guardadas pelo prazo legal.",
    button: "Cancelar a exclusão",
  },
  account_deleted: {
    subject: "Sua conta Dexlane foi excluída",
    text: "Sua conta e seus dados foram excluídos em {date}. Obrigado por usar a Dexlane.",
  },
  data_export_ready: {
    subject: "Sua exportação de dados está pronta",
    text: "Sua exportação fica disponível por 7 dias. É preciso estar logado para baixá-la.",
    button: "Baixar minha exportação",
  },

  // ───────────────────────── eBay ─────────────────────────

  ebay_token_expiring: {
    subject: "Sua conexão com o eBay expira em {date}",
    text: "Para que a Dexlane continue publicando suas cartas e sincronizando seu estoque, reconecte sua conta do eBay. Leva um minuto.",
    button: "Reconectar o eBay",
  },
  ebay_disconnected: {
    subject: "A Dexlane não tem mais acesso à sua conta do eBay",
    text: "Desde {date}, a Dexlane não consegue mais publicar nem sincronizar seu estoque ({cause}). Seus anúncios que já estão no ar continuam no ar, mas os preços e as quantidades deles não são mais atualizados.",
    warning: "Atenção: uma carta vendida em outro lugar não será mais retirada do eBay automaticamente.",
    button: "Reconectar o eBay",
    causes: {
      expired: "a conexão expirou",
      revoked: "o acesso foi removido pelo eBay",
      refused: "o eBay recusou a conexão",
    },
  },
  ebay_account_closed: {
    subject: "Sua conta do eBay foi encerrada",
    text: "O eBay nos informou o encerramento da conta {pseudo_ebay}. Excluímos os dados do eBay associados à sua conta Dexlane. Para continuar publicando, conecte outra conta do eBay.",
  },

  // ───────────────────────── Fonctionnement ─────────────────────────

  quota_80: {
    subject: "Você usou 80% das suas cartas do mês",
    text: "{utilisees} cartas publicadas de {quota} neste mês, e {reserve} cartas na sua reserva. Sua cota é renovada em {date_renouvellement}.",
    button: "Ver as opções",
  },
  quota_reached: {
    subject: "Sua cota do mês foi atingida",
    pause: "Suas publicações estão pausadas até {date_renouvellement}.",
    continuePackAndPlan: "Para continuar agora mesmo: um pacote de {pack_cartes} cartas por {pack_prix}, ou o plano {forfait_superieur}.",
    continuePack: "Para continuar agora mesmo: um pacote de {pack_cartes} cartas por {pack_prix}.",
    continuePlan: "Para continuar agora mesmo: o plano {forfait_superieur}.",
    online: "Seus anúncios que estão no ar não são afetados.",
    button: "Continuar publicando",
  },
  publish_failures_digest: {
    subjectOne: "1 anúncio não pôde ser publicado",
    subject: "{n} anúncios não puderam ser publicados",
    intro: "Estas cartas não puderam ser colocadas no ar:",
    button: "Corrigir os anúncios",
    reasons: {
      EBAY_NOT_CONNECTED: "a conexão com o eBay foi perdida",
      QUOTA_EXCEEDED: "a cota do mês foi atingida",
      MISSING_PHOTO: "falta uma foto",
      MISSING_PRICE: "o preço não foi definido",
      EBAY_SETTINGS_MISSING: "as configurações de venda do eBay estão incompletas",
      EBAY_REJECTED: "o eBay recusou o anúncio",
      EBAY_UNAVAILABLE: "o eBay não respondeu",
      OUT_OF_STOCK: "a carta não está mais em estoque",
      other: "erro inesperado",
    } as Record<string, string>,
  },
  batch_scan_ready: {
    subject: "Sua importação de {n} cartas está pronta",
    text: "{reconnues} cartas reconhecidas, {a_verifier} para verificar antes de publicar.",
    button: "Ver a importação",
  },

  // ───────────────────────── Produit ─────────────────────────

  onboarding_connect_ebay: {
    subject: "Falta uma etapa",
    text: "Para publicar suas cartas, a Dexlane precisa acessar sua conta do eBay. Leva um minuto, pela conexão oficial do eBay, e você pode remover esse acesso a qualquer momento pelo eBay.",
    button: "Conectar o eBay",
  },
  onboarding_first_listing: {
    subject: "Suas {quota_disponible} cartas do mês estão esperando por você",
    subjectUnlimited: "Suas cartas estão esperando por você",
    text: "Adicione uma carta, confira a ficha, publique. A primeira leva dois minutos, as próximas bem menos. Ficou com alguma dúvida? Responda a este e-mail, sou eu quem lê.",
    button: "Publicar minha primeira carta",
  },
  monthly_recap: {
    subject: "Seu mês de {mois} na Dexlane",
    intro: "Aqui está o seu mês de {mois}. O detalhamento, o faturamento e uma imagem para compartilhar estão esperando por você no aplicativo.",
    published: "cartas publicadas",
    sold: "cartas vendidas",
    saved: "de tempo economizado",
    button: "Ver meu resumo",
  },
  annual_recap: {
    subject: "Seu ano de {annee} na Dexlane",
    intro: "Aqui está o seu ano de {annee}. O detalhamento, o faturamento e uma imagem para compartilhar estão esperando por você no aplicativo.",
    button: "Ver meu ano",
  },

  // ───────────────────────── Commandes à préparer ─────────────────────────

  orders_digest: {
    subjectOne: "1 pedido a preparar",
    subject: "{n} pedidos a preparar",
    intro: "Os pedidos que estão esperando para ser preparados:",
    order: "Pedido {numero}",
    cardsOne: "1 carta",
    cards: "{n} cartas",
    button: "Preparar os pedidos",
  },

  // ───────────────────────── Service (hors catalogue) ─────────────────────────

  team_invitation: {
    subject: "Você foi convidado para a Dexlane",
    text: "{invitant} convida você para participar da conta Dexlane que administra: o estoque, os anúncios e as vendas. O link é válido por 7 dias. Se você não conhece essa pessoa, ignore esta mensagem.",
    button: "Entrar na conta",
  },
  support_request: {
    subject: "Suporte Dexlane: {objet}",
    subjectPriority: "[PRIORITÁRIO] Suporte Dexlane: {objet}",
    from: "De",
    plan: "Plano",
    priority: "Prioridade",
    priorityValue: "Suporte prioritário",
  },
};
