import { Pool } from 'pg'
import { config } from '../config'

const pool = new Pool({
  connectionString: config.DATABASE_URL,
})

export async function checkDatabaseHealth(): Promise<void> {
  const result = await pool.query('SELECT NOW()')
  if (!result.rows.length) throw new Error('Database not responding')
}

export async function getVideo(videoId: string) {
  const result = await pool.query('SELECT * FROM videos WHERE id = $1', [videoId])
  return result.rows[0]
}

export async function listVideos(status?: string, limit = 20, offset = 0) {
  if (status) {
    const result = await pool.query(
      'SELECT * FROM videos WHERE status = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
      [status, limit, offset]
    )
    return result.rows
  }
  const result = await pool.query(
    'SELECT * FROM videos ORDER BY created_at DESC LIMIT $1 OFFSET $2',
    [limit, offset]
  )
  return result.rows
}

export async function createVideo(title: string, originalKey: string, sizeBytes: number) {
  const result = await pool.query(
    'INSERT INTO videos (title, original_key, size_bytes, status) VALUES ($1, $2, $3, $4) RETURNING *',
    [title, originalKey, sizeBytes, 'pending']
  )
  return result.rows[0]
}

export async function updateVideo(videoId: string, updates: Record<string, any>) {
  const keys = Object.keys(updates)
  const values = Object.values(updates)
  const setClause = keys.map((key, i) => `${key} = $${i + 2}`).join(', ')
  const query = `UPDATE videos SET ${setClause}, updated_at = NOW() WHERE id = $1 RETURNING *`
  const result = await pool.query(query, [videoId, ...values])
  return result.rows[0]
}

export async function deleteVideo(videoId: string) {
  await pool.query('DELETE FROM videos WHERE id = $1', [videoId])
}
