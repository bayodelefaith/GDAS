import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => cleanup());

// Screens fetch through several steps (me, then data); give slow machines and CI room before a lookup gives up.
configure({ asyncUtilTimeout: 5000 });
