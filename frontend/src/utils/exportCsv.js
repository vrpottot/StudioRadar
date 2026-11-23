import { getLeadGrade } from '../data/leadsData';
/**
 * Экспорт списка лидов в формат CSV с поддержкой UTF-8 BOM для корректного открытия в Excel
 */
export function exportLeadsToCsv(leads, filename = 'studioradar_leads.csv') {
  if (!leads || leads.length === 0) {
    alert('Нет лидов для экспорта');
    return;
  }

  const headers = [
    'ID',
    'Компания',
    'Отрасль (Сфера)',
    'Услуга',
    'Грейд',
    'Match Score (%)',
    'Бюджет',
    'Непроверенные данные',
    'Телефон',
    'Контактное лицо',
    'Источник',
    'Статус',
    'Текст задачи / Запрос',
    'Решение ИИ',
    'Ссылка',
    'Дата'
  ];

  const cell = value => {
    let text = String(value ?? '');
    if (/^[\s]*[=+\-@\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const rows = leads.map(l => [
    l.id, l.company, l.industry, l.service,
    l.grade || getLeadGrade(l.score), l.score ?? '', l.budgetStatus === 'unpriced' ? 'Бюджет нужно уточнить' : l.budget, (l.reviewFlags || []).map(flag => ({budget:'Бюджет',company:'Заказчик',country:'География',direct_client:'Прямой заказчик'}[flag]||flag)).join(', '), l.phone,
    l.contactName, l.source, l.status, l.requestText,
    l.suggestedSolution, l.url, l.date
  ].map(cell));

  const csvContent = '\uFEFF' + [
    headers.join(';'),
    ...rows.map(e => e.join(';'))
  ].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
