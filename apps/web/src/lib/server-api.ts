// Lecture publique depuis le serveur Next : seule l'API sait ce qui est publié.
const apiUrl = process.env['API_URL'] ?? 'http://127.0.0.1:4000';

/** `null` si la ressource n'existe pas. Toute autre panne remonte à la page d'erreur. */
export async function publicApi<T>(path: string): Promise<T | null> {
  const response = await fetch(`${apiUrl}/v1/${path}`, { next: { revalidate: 60 } });
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) throw new Error(`API publique : ${response.status}`);
  return ((await response.json()) as { data: T }).data;
}
