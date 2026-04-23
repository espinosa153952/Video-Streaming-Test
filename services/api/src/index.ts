import 'dotenv/config'
import app from './app'
import { config } from './config'

app.listen(config.PORT, () => {
  console.log(`API listening on port ${config.PORT}`)
})
