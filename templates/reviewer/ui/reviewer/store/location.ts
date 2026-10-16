export const readHash = () => /^#\/([0-9a-f-]{36})$/.exec(window.location.hash)?.[1];
