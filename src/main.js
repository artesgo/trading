import { mount } from 'svelte';
import App from './App.svelte';

// refresh lands at the top; the default restoration scrolls against the
// half-loaded page and ends up a few px off
history.scrollRestoration = 'manual';

mount(App, { target: document.getElementById('app') });