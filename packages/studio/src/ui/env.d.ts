// vite resolves these; tsc only needs to know the import is legal and carries no type
declare module '*.css';
declare module '@fontsource-variable/*';
declare module '*.svg' {
  const url: string;
  export default url;
}
