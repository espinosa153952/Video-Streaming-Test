import { Pool } from 'pg'
import { config } from '../config'

const pool = new Pool({
  connectionString: config.DATABASE_URL,
})

export async function getVideo(videoId: string) {
  const result = await pool.query('SELECT * FROM videos WHERE id = $1', [videoId])
  return result.rows[0]
}

export async function updateVideo(videoId: string, updates: Record<string, any>) {
  const keys = Object.keys(updates)
  const values = Object.values(updates)
  const setClause = keys.map((key, i) => `${key} = $${i + 2}`).join(', ')
  const query = `UPDATE videos SET ${setClause}, updated_at = NOW() WHERE id = $1`
  await pool.query(query, [videoId, ...values])
}