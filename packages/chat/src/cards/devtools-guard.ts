/**
 * Keeps OpenUI's development "Inspect" widget out of every Leaf surface.
 *
 * @openuidev/react-lang's web entry auto-mounts devtools when NODE_ENV is "development", and that widget downloads
 * its code from cdn.jsdelivr.net at a floating major version. Leaf dev servers and worktree test hosts must not run
 * remote code, so this module claims OpenUI's own once-per-realm auto-mount flag first. It must be the first import
 * of every module that imports @openuidev/react-lang.
 */
const AUTO_MOUNT_FLAG = Symbol.for("openui.devtools.autoMount")
;(globalThis as { [key: symbol]: boolean | undefined })[AUTO_MOUNT_FLAG] = true

export {}
