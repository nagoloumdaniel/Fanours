import { removeContainer } from './local-stack.mjs';

export default function teardown() {
  removeContainer('fanours-e2e-postgres');
  removeContainer('fanours-e2e-redis');
}
