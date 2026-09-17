/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@popperjs/core", "tippy.js", "@tiptap/react", "@tiptap/extension-floating-menu", "@tiptap/extension-bubble-menu"],
  turbopack: {
    resolveAlias: {
      "@popperjs/core": "@popperjs/core/dist/cjs/popper.js",
    },
  },
};

export default nextConfig;
