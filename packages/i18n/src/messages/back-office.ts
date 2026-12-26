// Back-office de la phase 4 : une ligne par clé, les trois langues côte à côte.
export const backOffice = {
  'bo.stepUp.open': ['Confirmer mon identité', 'Confirm my identity', '确认我的身份'],
  'bo.stepUp.title': ['Nouveau code requis', 'New code required', '需要新的验证码'],
  'bo.stepUp.description': [
    'Cette action demande un code saisi depuis moins de 10 minutes.',
    'This action needs a code entered less than 10 minutes ago.',
    '此操作需要在 10 分钟内输入过验证码。',
  ],
  'bo.stepUp.confirm': ['Vérifier le code', 'Check the code', '验证代码'],
  'bo.stepUp.failed': [
    'Code refusé. Réessayez.',
    'Code refused. Try again.',
    '验证码无效，请重试。',
  ],
  'bo.audited': [
    'Vos actions dans cet espace sont enregistrées.',
    'Your actions in this area are logged.',
    '您在此区域的操作会被记录。',
  ],
  'bo.nav.orders': ['Commandes', 'Orders', '订单'],
  'bo.orders.number': ['Numéro', 'Number', '订单号'],
  'bo.orders.total': ['Montant', 'Amount', '金额'],
  'bo.orders.date': ['Date', 'Date', '日期'],
  'bo.orders.from': ['Du (AAAA-MM-JJ)', 'From (YYYY-MM-DD)', '起始日期 (YYYY-MM-DD)'],
  'bo.orders.to': ['Au (AAAA-MM-JJ)', 'To (YYYY-MM-DD)', '结束日期 (YYYY-MM-DD)'],
  'bo.orders.currency': ['Devise', 'Currency', '币种'],
  'bo.orders.select': ['Sélectionner {number}', 'Select {number}', '选择 {number}'],
  'bo.orders.selected': [
    'Commandes sélectionnées : {count}',
    'Selected orders: {count}',
    '已选订单：{count}',
  ],
  'bo.orders.export': ['Exporter en CSV', 'Export as CSV', '导出 CSV'],
  'bo.orders.exportSelection': ['Exporter la sélection', 'Export selection', '导出所选'],
  'bo.orders.more': ['Voir plus de commandes', 'Show more orders', '查看更多订单'],
  'bo.orders.lines': ['Articles', 'Items', '商品'],
  'bo.orders.quantity': ['Quantité', 'Quantity', '数量'],
  'bo.orders.unit': ['Prix unitaire', 'Unit price', '单价'],
  'bo.orders.lineTotal': ['Total de la ligne', 'Line total', '行合计'],
  'bo.orders.history': ['Historique', 'History', '历史记录'],
  'bo.orders.payments': ['Paiements', 'Payments', '付款'],
  'bo.orders.noPayment': ['Aucun paiement enregistré.', 'No payment recorded.', '暂无付款记录。'],
  'bo.orders.customer': ['Client', 'Customer', '客户'],
  'bo.orders.shipping': ['Adresse de livraison', 'Delivery address', '收货地址'],
  'bo.orders.billing': ['Adresse de facturation', 'Billing address', '账单地址'],
  'bo.orders.hidden': [
    'Votre rôle ne donne pas accès au client, aux adresses ni aux notes.',
    'Your role cannot see the customer, addresses or notes.',
    '您的角色无法查看客户、地址和备注。',
  ],
  'bo.orders.notes': ['Notes internes', 'Internal notes', '内部备注'],
  'bo.orders.notesHint': [
    'Jamais visibles par le client. Une note ne se modifie pas.',
    'Never visible to the customer. A note cannot be edited.',
    '客户无法看到。备注不可修改。',
  ],
  'bo.orders.noNote': ['Aucune note.', 'No note.', '暂无备注。'],
  'bo.orders.noteLabel': ['Nouvelle note', 'New note', '新备注'],
  'bo.orders.notePlaceholder': [
    'Client prévenu par téléphone',
    'Customer told by phone',
    '已电话通知客户',
  ],
  'bo.orders.noteAdd': ['Ajouter la note', 'Add note', '添加备注'],
  'bo.orders.actions': ['Actions', 'Actions', '操作'],
  'bo.orders.noAction': [
    'Aucune action directe pour cet état.',
    'No direct action for this status.',
    '此状态下没有可直接执行的操作。',
  ],
  'bo.orders.moveTo': ['Passer à « {status} »', 'Move to “{status}”', '变更为“{status}”'],
  'bo.orders.cancel': ['Annuler la commande', 'Cancel order', '取消订单'],
  'bo.orders.shipment': ['Gérer l’expédition', 'Manage shipment', '管理发货'],
  'bo.orders.back': ['Retour aux commandes', 'Back to orders', '返回订单列表'],
  'bo.failed': [
    'L’action a échoué. Vérifiez la saisie puis réessayez.',
    'The action failed. Check your input and try again.',
    '操作失败。请检查输入后重试。',
  ],
  'bo.saved': ['Enregistré.', 'Saved.', '已保存。'],
} as const satisfies Record<string, readonly [string, string, string]>;

export type BackOfficeKey = keyof typeof backOffice;

/** Colonne d'une langue : 0 français, 1 anglais, 2 chinois. */
export const backOfficeIn = (column: 0 | 1 | 2) =>
  Object.fromEntries(
    Object.entries(backOffice).map(([key, texts]) => [key, texts[column]]),
  ) as Record<BackOfficeKey, string>;
