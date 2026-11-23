export async function requestJson(url, options) {
  const response = await fetch(url, { credentials: 'include', ...options });
  if (response.status === 401 && !url.includes('/auth/login')) window.dispatchEvent(new Event('auth-required'));
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || `Сервер вернул HTTP ${response.status}. Проверьте терминал backend.`);
  if (data === null) throw new Error('Backend вернул некорректный ответ');
  if (data.success === false) throw new Error(data.error || 'Операция не выполнена');
  return data;
}
