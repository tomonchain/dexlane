import type { Messages } from "./fr";

/**
 * Textes des e-mails, en japonais (#225) : même forme que `fr.ts`, mêmes `{variables}` (vérifié par les tests). Choisi
 * d'après la langue de l'utilisateur.
 */
export const ja: Messages = {
  common: {
    brand: "Dexlane",
    signatureTeam: "Dexlane チーム",
    buttonFallback: "ボタンが動作しない場合は、次のリンクをブラウザにコピーしてください：",
    footerMandatory: "Dexlane アカウントに関するサービスメールです。他のメールの配信を停止している場合でも、このメールは届きます。",
    footerService: "Dexlane からのサービスメールです。",
    unsubscribe: "この種類のメールの配信を停止",
    manage: "通知の設定を管理",
    and: "と",
    more: "ほか {n} 件",
  },

  categories: {
    security: { label: "アカウントとセキュリティ", explanation: "メールアドレスの確認、パスワード、通常と異なるログイン：アカウントを守るための通知です。" },
    billing: { label: "請求", explanation: "お支払い、プラン、解約、更新：法令およびご利用のプランに関わる通知です。" },
    legal: { label: "規約とデータ", explanation: "規約や料金の変更、データの削除とエクスポートについての通知です。" },
    ebay: { label: "eBay 連携", explanation: "Dexlane が eBay アカウントにアクセスできなくなると、出品情報が同期されなくなります。" },
    operations: { label: "運用", explanation: "今月の上限、公開に失敗した出品、インポートの完了。" },
    product: { label: "はじめ方とまとめ", explanation: "はじめ方に関する2通のリマインダー、月ごと・年ごとのまとめ。" },
    digest: { label: "準備する注文", explanation: "毎朝8時に、準備が必要な注文の一覧をお届けします（ある場合のみ）。" },
    marketing: { label: "Dexlane のお知らせ", explanation: "月1通まで、ご希望の場合のみお送りします。" },
    service: { label: "サービス", explanation: "" },
  },

  marketingConsent: "Dexlane のお知らせを受け取る（月1通まで）。",

  // ───────────────────────── Sécurité ─────────────────────────

  verify_email: {
    subject: "メールアドレスの確認",
    text: "Dexlane へようこそ！アカウントを有効にするため、メールアドレスを確認してください。このリンクの有効期限は24時間です。アカウントを作成した覚えがない場合は、このメールを無視してください。",
    button: "メールアドレスを確認する",
  },
  password_reset: {
    subject: "パスワードの再設定",
    text: "パスワードの再設定がリクエストされました。このリンクの有効期限は30分で、1回のみ使用できます。心当たりがない場合は、このメールを無視してください。パスワードは変更されません。",
    button: "新しいパスワードを設定する",
  },
  password_changed: {
    subject: "パスワードが変更されました",
    text: "Dexlane アカウントのパスワードが{date}の{heure}に変更されました。心当たりがない場合は、すぐにパスワードを再設定し、このメールに返信してお知らせください。",
    button: "パスワードを再設定する",
  },
  email_change_old: {
    subject: "アカウントのメールアドレスが変更されました",
    text: "Dexlane アカウントのメールアドレスが{nouvelle_adresse_masquee}に変更されます。心当たりがない場合は、下のボタンからこの変更をブロックしてください。ボタンの有効期限は7日間です。",
    button: "心当たりがありません",
  },
  email_change_new: {
    subject: "新しいメールアドレスの確認",
    text: "このメールアドレスを Dexlane アカウントで使用するには、確認が必要です。このリンクの有効期限は24時間です。",
    button: "このメールアドレスを確認する",
  },
  two_factor_changed: {
    subjectOn: "二段階認証が有効になりました",
    subjectOff: "二段階認証が無効になりました",
    textOn: "アカウントの二段階認証が{date}の{heure}に有効になりました。心当たりがない場合は、パスワードを再設定し、ご連絡ください。",
    textOff: "アカウントの二段階認証が{date}の{heure}に無効になりました。心当たりがない場合は、パスワードを再設定し、ご連絡ください。",
  },
  new_device_login: {
    subject: "アカウントへの新しいログイン",
    text: "{date}の{heure}に、{pays}の{systeme}上の{navigateur}からログインがありました。ご本人の場合は、操作は不要です。心当たりがない場合は、すぐにパスワードを変更してください。",
    button: "パスワードを変更する",
    unknownBrowser: "不明なブラウザ",
    unknownSystem: "不明なシステム",
    unknownCountry: "不明な国",
  },
  support_access: {
    subject: "サポートがアカウントを確認しました",
    text: "{date}の{heure}に、Dexlane チームの{prenom}が、お問い合わせ {reference} に対応するため、アカウントを閲覧専用で確認しました。変更は一切行っていません。ご質問がある場合は、このメールに返信してください。",
  },
  already_registered: {
    subject: "Dexlane アカウントはすでにあります",
    text: "このメールアドレスで新規登録がありましたが、すでに Dexlane アカウントが存在します。ご本人の場合は、ログインしてください。パスワードをお忘れの場合は、ログインページから再設定できます。心当たりがない場合は、このメールを無視してください。アカウントに変更はありません。",
    button: "ログインする",
  },

  // ───────────────────────── Conditions et données ─────────────────────────

  terms_or_price_change: {
    subjectTerms: "利用規約の変更について",
    subjectPrices: "料金の変更について",
    changes: "変更内容",
    effective: "適用開始日",
    rightToCancel: "変更に同意されない場合は、この日までであれば無料で解約できます。",
  },
  account_deletion_requested: {
    subject: "アカウント削除のリクエスト",
    text: "Dexlane アカウントは{date_suppression}に削除されます。それまでは取り消すことができます。削除すると、Dexlane から eBay アカウントへのアクセスが解除され、データは消去されます。すでに公開中の出品は eBay に残ります。請求書は法定の期間保管されます。",
    button: "削除を取り消す",
  },
  account_deleted: {
    subject: "Dexlane アカウントを削除しました",
    text: "アカウントとデータを{date}に削除しました。Dexlane をご利用いただき、ありがとうございました。",
  },
  data_export_ready: {
    subject: "データのエクスポートが完了しました",
    text: "エクスポートは7日間ダウンロードできます。ダウンロードするにはログインが必要です。",
    button: "エクスポートをダウンロードする",
  },

  // ───────────────────────── eBay ─────────────────────────

  ebay_token_expiring: {
    subject: "eBay との連携が{date}に期限切れになります",
    text: "Dexlane がカードの出品と在庫の同期を続けられるよう、eBay アカウントを再接続してください。1分で完了します。",
    button: "eBay を再接続する",
  },
  ebay_disconnected: {
    subject: "Dexlane が eBay アカウントにアクセスできなくなりました",
    text: "{date}以降、Dexlane は出品と在庫の同期ができなくなっています（{cause}）。すでに公開中の出品はそのまま残りますが、価格と数量は更新されなくなります。",
    warning: "ご注意：他の場所で売れたカードは、eBay から自動的に取り下げられなくなります。",
    button: "eBay を再接続する",
    causes: {
      expired: "連携の期限が切れました",
      revoked: "eBay 側でアクセスが解除されました",
      refused: "eBay が接続を拒否しました",
    },
  },
  ebay_account_closed: {
    subject: "eBay アカウントが閉鎖されました",
    text: "eBay から、アカウント {pseudo_ebay} が閉鎖されたと連絡がありました。Dexlane アカウントに紐づく eBay のデータは削除しました。出品を続けるには、別の eBay アカウントを接続してください。",
  },

  // ───────────────────────── Fonctionnement ─────────────────────────

  quota_80: {
    subject: "今月のカード上限の80%を使用しました",
    text: "今月は{quota}枚のうち{utilisees}枚のカードを公開済みで、予備として{reserve}枚のカードがあります。上限は{date_renouvellement}にリセットされます。",
    button: "オプションを見る",
  },
  quota_reached: {
    subject: "今月の上限に達しました",
    pause: "{date_renouvellement}まで、公開は一時停止されます。",
    continuePackAndPlan: "今すぐ続けるには、{pack_cartes}枚のカードパック（{pack_prix}）か、{forfait_superieur}プランをご利用ください。",
    continuePack: "今すぐ続けるには、{pack_cartes}枚のカードパック（{pack_prix}）をご利用ください。",
    continuePlan: "今すぐ続けるには、{forfait_superieur}プランをご利用ください。",
    online: "公開中の出品には影響しません。",
    button: "公開を続ける",
  },
  publish_failures_digest: {
    subjectOne: "1件の出品を公開できませんでした",
    subject: "{n}件の出品を公開できませんでした",
    intro: "次のカードを出品できませんでした：",
    button: "出品を修正する",
    reasons: {
      EBAY_NOT_CONNECTED: "eBay との連携が切れています",
      QUOTA_EXCEEDED: "今月の上限に達しています",
      MISSING_PHOTO: "写真がありません",
      MISSING_PRICE: "価格が設定されていません",
      EBAY_SETTINGS_MISSING: "eBay の販売設定が完了していません",
      EBAY_REJECTED: "eBay が出品を拒否しました",
      EBAY_UNAVAILABLE: "eBay が応答しませんでした",
      OUT_OF_STOCK: "カードの在庫がありません",
      other: "予期しないエラー",
    } as Record<string, string>,
  },
  batch_scan_ready: {
    subject: "{n}枚のカードのインポートが完了しました",
    text: "{reconnues}枚のカードを認識しました。公開前に確認が必要なカードは{a_verifier}枚です。",
    button: "インポートを見る",
  },

  // ───────────────────────── Produit ─────────────────────────

  onboarding_connect_ebay: {
    subject: "あと1ステップです",
    text: "カードを出品するには、Dexlane が eBay アカウントにアクセスできるようにする必要があります。eBay 公式の連携を使うので1分で完了し、このアクセスはいつでも eBay 側で解除できます。",
    button: "eBay を接続する",
  },
  onboarding_first_listing: {
    subject: "今月の{quota_disponible}枚のカードをお待ちしています",
    subjectUnlimited: "カードをお待ちしています",
    text: "カードを追加して、カード情報を確認し、公開するだけです。最初の1枚は2分ほどかかりますが、2枚目以降はずっと早くなります。ご質問がある場合は、このメールに返信してください。私が直接読んでいます。",
    button: "最初のカードを公開する",
  },
  monthly_recap: {
    subject: "Dexlane での{mois}のまとめ",
    intro: "{mois}のまとめをお届けします。詳細、売上、シェア用の画像はアプリでご覧いただけます。",
    published: "公開したカード",
    sold: "売れたカード",
    saved: "節約できた時間",
    button: "まとめを見る",
  },
  annual_recap: {
    subject: "Dexlane での{annee}年のまとめ",
    intro: "{annee}年のまとめをお届けします。詳細、売上、シェア用の画像はアプリでご覧いただけます。",
    button: "1年のまとめを見る",
  },

  // ───────────────────────── Commandes à préparer ─────────────────────────

  orders_digest: {
    subjectOne: "準備する注文が1件あります",
    subject: "準備する注文が{n}件あります",
    intro: "準備を待っている注文：",
    order: "注文 {numero}",
    cardsOne: "カード1枚",
    cards: "カード{n}枚",
    button: "注文を準備する",
  },

  // ───────────────────────── Service (hors catalogue) ─────────────────────────

  team_invitation: {
    subject: "Dexlane に招待されました",
    text: "{invitant}さんから、Dexlane アカウント（在庫、出品、販売）への招待が届いています。リンクの有効期限は7日間です。この方をご存じない場合は、このメールを無視してください。",
    button: "アカウントに参加する",
  },
  support_request: {
    subject: "Dexlane サポート：{objet}",
    subjectPriority: "[優先] Dexlane サポート：{objet}",
    from: "送信者",
    plan: "プラン",
    priority: "優先度",
    priorityValue: "優先サポート",
  },
};
