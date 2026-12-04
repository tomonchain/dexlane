import type { Messages } from "./fr";

/**
 * Textes des e-mails, en espagnol (#225) : même forme que `fr.ts`, mêmes `{variables}` (vérifié par les tests). Choisi
 * d'après la langue de l'utilisateur.
 */
export const es: Messages = {
  common: {
    brand: "Dexlane",
    signatureTeam: "El equipo de Dexlane",
    buttonFallback: "¿No funciona el botón? Copia este enlace en tu navegador:",
    footerMandatory: "Correo de servicio vinculado a tu cuenta de Dexlane. Lo recibes aunque te hayas dado de baja de los demás correos.",
    footerService: "Correo de servicio enviado por Dexlane.",
    unsubscribe: "Darme de baja de este tipo de correos",
    manage: "Gestionar mis notificaciones",
    and: "y",
    more: "y {n} más",
  },

  categories: {
    security: { label: "Cuenta y seguridad", explanation: "Confirmación de correo, contraseña, inicios de sesión inusuales: para proteger tu cuenta." },
    billing: { label: "Facturación", explanation: "Pagos, plan, cancelación y renovación: la ley y tu plan dependen de ello." },
    legal: { label: "Condiciones y datos", explanation: "Cambios en las condiciones o los precios, eliminación y exportación de tus datos." },
    ebay: { label: "Conexión con eBay", explanation: "Cuando Dexlane pierde el acceso a tu cuenta de eBay, tus anuncios dejan de sincronizarse." },
    operations: { label: "Funcionamiento", explanation: "Cuota del mes, publicaciones fallidas, importación terminada." },
    product: { label: "Primeros pasos y resúmenes", explanation: "Los dos recordatorios de inicio, el resumen del mes y del año." },
    digest: { label: "Pedidos por preparar", explanation: "Cada mañana a las 8 h, la lista de pedidos por preparar, si los hay." },
    marketing: { label: "Novedades de Dexlane", explanation: "Un correo al mes como máximo, solo si lo has pedido." },
    service: { label: "Servicio", explanation: "" },
  },

  marketingConsent: "Quiero recibir las novedades de Dexlane (un correo al mes como máximo).",

  // ───────────────────────── Sécurité ─────────────────────────

  verify_email: {
    subject: "Confirma tu correo electrónico",
    text: "¡Te damos la bienvenida a Dexlane! Confirma tu dirección para activar tu cuenta. Este enlace es válido durante 24 horas. Si no has creado ninguna cuenta, ignora este mensaje.",
    button: "Confirmar mi correo",
  },
  password_reset: {
    subject: "Restablece tu contraseña",
    text: "Has solicitado restablecer tu contraseña. Este enlace es válido durante 30 minutos y solo funciona una vez. ¿No has sido tú? Ignora este mensaje: tu contraseña no cambia.",
    button: "Elegir una contraseña nueva",
  },
  password_changed: {
    subject: "Tu contraseña ha sido modificada",
    text: "La contraseña de tu cuenta de Dexlane se modificó el {date} a las {heure}. Si no has sido tú, restablécela ahora mismo y escríbenos respondiendo a este correo.",
    button: "Restablecer mi contraseña",
  },
  email_change_old: {
    subject: "Se ha modificado el correo electrónico de tu cuenta",
    text: "La dirección de tu cuenta de Dexlane va a cambiar a {nouvelle_adresse_masquee}. Si no has sido tú, bloquea este cambio con el botón de abajo. Es válido durante 7 días.",
    button: "No he sido yo",
  },
  email_change_new: {
    subject: "Confirma tu nuevo correo electrónico",
    text: "Confirma esta dirección para usarla con tu cuenta de Dexlane. Este enlace es válido durante 24 horas.",
    button: "Confirmar esta dirección",
  },
  two_factor_changed: {
    subjectOn: "Autenticación en dos pasos activada",
    subjectOff: "Autenticación en dos pasos desactivada",
    textOn: "La autenticación en dos pasos de tu cuenta se activó el {date} a las {heure}. Si no has sido tú, restablece tu contraseña y escríbenos.",
    textOff: "La autenticación en dos pasos de tu cuenta se desactivó el {date} a las {heure}. Si no has sido tú, restablece tu contraseña y escríbenos.",
  },
  new_device_login: {
    subject: "Nuevo inicio de sesión en tu cuenta",
    text: "Inicio de sesión el {date} a las {heure} desde {navigateur} en {systeme}, {pays}. Si has sido tú, no tienes que hacer nada. Si no, cambia tu contraseña ahora mismo.",
    button: "Cambiar mi contraseña",
    unknownBrowser: "un navegador desconocido",
    unknownSystem: "un sistema desconocido",
    unknownCountry: "país desconocido",
  },
  support_access: {
    subject: "El soporte ha consultado tu cuenta",
    text: "El {date} a las {heure}, {prenom}, del equipo de Dexlane, consultó tu cuenta en modo de solo lectura para atender tu solicitud {reference}. No se ha hecho ninguna modificación. ¿Alguna duda? Responde a este correo.",
  },
  already_registered: {
    subject: "Ya tienes una cuenta de Dexlane",
    text: "Alguien se acaba de registrar con esta dirección, pero ya tiene una cuenta de Dexlane. Si has sido tú, inicia sesión. ¿Has olvidado tu contraseña? Puedes restablecerla desde la página de inicio de sesión. Si no has sido tú, ignora este mensaje: tu cuenta no ha cambiado.",
    button: "Iniciar sesión",
  },

  // ───────────────────────── Conditions et données ─────────────────────────

  terms_or_price_change: {
    subjectTerms: "Cambios en nuestras condiciones de uso",
    subjectPrices: "Cambios en nuestras tarifas",
    changes: "Qué cambia",
    effective: "Fecha de entrada en vigor",
    rightToCancel: "Si no estás de acuerdo, puedes darte de baja sin coste antes de esa fecha.",
  },
  account_deletion_requested: {
    subject: "Solicitud de eliminación de tu cuenta",
    text: "Tu cuenta de Dexlane se eliminará el {date_suppression}. Hasta entonces, puedes cancelarlo. La eliminación retira el acceso de Dexlane a tu cuenta de eBay y borra tus datos. Tus anuncios que ya están publicados siguen en eBay. Las facturas se conservan durante el plazo legal.",
    button: "Cancelar la eliminación",
  },
  account_deleted: {
    subject: "Tu cuenta de Dexlane ha sido eliminada",
    text: "Tu cuenta y tus datos se eliminaron el {date}. Gracias por haber usado Dexlane.",
  },
  data_export_ready: {
    subject: "Tu exportación de datos está lista",
    text: "Tu exportación está disponible durante 7 días. Tienes que haber iniciado sesión para descargarla.",
    button: "Descargar mi exportación",
  },

  // ───────────────────────── eBay ─────────────────────────

  ebay_token_expiring: {
    subject: "Tu conexión con eBay caduca el {date}",
    text: "Para que Dexlane siga publicando tus cartas y sincronizando tu stock, vuelve a conectar tu cuenta de eBay. Solo lleva un minuto.",
    button: "Volver a conectar eBay",
  },
  ebay_disconnected: {
    subject: "Dexlane ya no tiene acceso a tu cuenta de eBay",
    text: "Desde el {date}, Dexlane ya no puede publicar ni sincronizar tu stock ({cause}). Tus anuncios que ya están publicados siguen en línea, pero sus precios y cantidades ya no se actualizan.",
    warning: "Atención: una carta vendida en otro sitio ya no se retirará de eBay automáticamente.",
    button: "Volver a conectar eBay",
    causes: {
      expired: "la conexión ha caducado",
      revoked: "se retiró el acceso desde eBay",
      refused: "eBay ha rechazado la conexión",
    },
  },
  ebay_account_closed: {
    subject: "Tu cuenta de eBay ha sido cerrada",
    text: "eBay nos ha informado del cierre de la cuenta {pseudo_ebay}. Hemos eliminado los datos de eBay asociados a tu cuenta de Dexlane. Para seguir publicando, conecta otra cuenta de eBay.",
  },

  // ───────────────────────── Fonctionnement ─────────────────────────

  quota_80: {
    subject: "Has usado el 80 % de tus cartas del mes",
    text: "{utilisees} cartas publicadas de {quota} este mes, y {reserve} cartas en tu reserva. Tu cuota se renueva el {date_renouvellement}.",
    button: "Ver las opciones",
  },
  quota_reached: {
    subject: "Has alcanzado tu cuota del mes",
    pause: "Tus publicaciones están en pausa hasta el {date_renouvellement}.",
    continuePackAndPlan: "Para continuar ahora mismo: un pack de {pack_cartes} cartas por {pack_prix}, o el plan {forfait_superieur}.",
    continuePack: "Para continuar ahora mismo: un pack de {pack_cartes} cartas por {pack_prix}.",
    continuePlan: "Para continuar ahora mismo: el plan {forfait_superieur}.",
    online: "Tus anuncios en línea no se ven afectados.",
    button: "Seguir publicando",
  },
  publish_failures_digest: {
    subjectOne: "1 anuncio no se ha podido publicar",
    subject: "{n} anuncios no se han podido publicar",
    intro: "Estas cartas no se han podido publicar:",
    button: "Corregir los anuncios",
    reasons: {
      EBAY_NOT_CONNECTED: "se ha perdido la conexión con eBay",
      QUOTA_EXCEEDED: "se ha alcanzado la cuota del mes",
      MISSING_PHOTO: "falta una foto",
      MISSING_PRICE: "no se ha fijado el precio",
      EBAY_SETTINGS_MISSING: "los ajustes de venta de eBay están incompletos",
      EBAY_REJECTED: "eBay ha rechazado el anuncio",
      EBAY_UNAVAILABLE: "eBay no respondía",
      OUT_OF_STOCK: "la carta ya no está en stock",
      other: "error inesperado",
    },
  },
  batch_scan_ready: {
    subject: "Tu importación de {n} cartas está lista",
    text: "{reconnues} cartas reconocidas, {a_verifier} por revisar antes de publicar.",
    button: "Ver la importación",
  },

  // ───────────────────────── Produit ─────────────────────────

  onboarding_connect_ebay: {
    subject: "Te falta un paso",
    text: "Para publicar tus cartas, Dexlane necesita acceder a tu cuenta de eBay. Solo lleva un minuto, a través de la conexión oficial de eBay, y puedes retirar este acceso en cualquier momento desde eBay.",
    button: "Conectar eBay",
  },
  onboarding_first_listing: {
    subject: "Tus {quota_disponible} cartas del mes te esperan",
    subjectUnlimited: "Tus cartas te esperan",
    text: "Añade una carta, revisa la ficha y publica. La primera lleva dos minutos; las siguientes, mucho menos. ¿Alguna duda? Responde a este correo, lo leo yo.",
    button: "Publicar mi primera carta",
  },
  monthly_recap: {
    subject: "Tu mes de {mois} en Dexlane",
    intro: "Aquí tienes tu mes de {mois}. El detalle, la facturación y una imagen para compartir te esperan en la aplicación.",
    published: "cartas publicadas",
    sold: "cartas vendidas",
    saved: "de tiempo ahorrado",
    button: "Ver mi resumen",
  },
  annual_recap: {
    subject: "Tu año {annee} en Dexlane",
    intro: "Aquí tienes tu año {annee}. El detalle, la facturación y una imagen para compartir te esperan en la aplicación.",
    button: "Ver mi año",
  },

  // ───────────────────────── Commandes à préparer ─────────────────────────

  orders_digest: {
    subjectOne: "1 pedido por preparar",
    subject: "{n} pedidos por preparar",
    intro: "Los pedidos que esperan a ser preparados:",
    order: "Pedido {numero}",
    cardsOne: "1 carta",
    cards: "{n} cartas",
    button: "Preparar los pedidos",
  },

  // ───────────────────────── Service (hors catalogue) ─────────────────────────

  team_invitation: {
    subject: "Te han invitado a Dexlane",
    text: "{invitant} te invita a unirte a su cuenta de Dexlane: su stock, sus anuncios y sus ventas. El enlace es válido durante 7 días. Si no conoces a esta persona, ignora este mensaje.",
    button: "Unirme a la cuenta",
  },
  support_request: {
    subject: "Soporte de Dexlane: {objet}",
    subjectPriority: "[PRIORITARIO] Soporte de Dexlane: {objet}",
    from: "De",
    plan: "Plan",
    priority: "Prioridad",
    priorityValue: "Soporte prioritario",
  },
};
