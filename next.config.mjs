import { randomUUID } from "node:crypto";

/** @type {import('next').NextConfig} */
const config = {
  generateBuildId: () => randomUUID(),
  // Next loads this config separately in each compiler. Only the actual
  // buildId is shared by the client and the server's version endpoint.
  webpack(config, { buildId, webpack }) {
    config.plugins.push(
      new webpack.DefinePlugin({
        "process.env.SAITNAL_COMPILED_BUILD": JSON.stringify(buildId),
      }),
    );
    return config;
  },
  // The development server can use Turbopack. Updates only run in the
  // production build, which this project compiles with --webpack.
  turbopack: {},
  // The floating development indicator overlaps the Home tab on small screens.
  devIndicators: false,
};

export default config;
