import { createTogetherApp } from './app.js';
import { config } from './config.js';

const { server } = createTogetherApp();

server.listen(config.port, '0.0.0.0', () => {
  console.log(`TOGETHER server listening on http://localhost:${config.port}`);
});
