// Pure parsers for the system files the host scripts read. Each takes the file's text.

const lines = (text) => text.split("\n").filter((line) => line.trim() && !line.trimStart().startsWith("#"));

/** /etc/passwd → [{name, uid, gid, home, shell}] */
export const parsePasswd = (text) =>
  lines(text).map((line) => {
    const [name, , uid, gid, , home, shell] = line.split(":");
    return { name, uid: Number(uid), gid: Number(gid), home, shell };
  });

/** /etc/group → [{name, gid, members}] */
export const parseGroup = (text) =>
  lines(text).map((line) => {
    const [name, , gid, members = ""] = line.split(":");
    return { name, gid: Number(gid), members: members.split(",").filter(Boolean) };
  });

/** /etc/os-release → {id, idLike: string[]} */
export const parseOsRelease = (text) => {
  const values = Object.fromEntries(
    lines(text).map((line) => {
      const separator = line.indexOf("=");
      return [line.slice(0, separator), line.slice(separator + 1).replace(/^["']|["']$/g, "")];
    }),
  );
  return { id: values.ID ?? "", idLike: (values.ID_LIKE ?? "").split(/\s+/).filter(Boolean) };
};

/** /etc/shells → the listed shells */
export const parseShells = (text) => lines(text).map((line) => line.trim());

/** Output of `git config --file <f> --list` → Map key → values (multi-valued keys keep every value). */
export const parseGitConfigList = (text) =>
  text
    .split("\n")
    .filter(Boolean)
    .reduce((config, line) => {
      const separator = line.indexOf("=");
      const key = separator === -1 ? line : line.slice(0, separator);
      const value = separator === -1 ? "true" : line.slice(separator + 1);
      return new Map(config).set(key, [...(config.get(key) ?? []), value]);
    }, new Map());
