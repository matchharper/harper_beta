/**
 * Lets a node:test file load components that import CSS (CSS modules): under
 * tsx a stylesheet is required as code. Import this before the component; class names read as undefined.
 */
if (!require.extensions[".css"]) require.extensions[".css"] = (module) => { module.exports = {}; };

export {};
