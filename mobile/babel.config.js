module.exports = function (api) {
  api.cache(true);
  return {
    presets: ["babel-preset-expo"],
    // Required by react-native-worklets, which react-native-audio-api's worklet
    // nodes and reanimated both build on.
    plugins: ["react-native-worklets/plugin"],
  };
};
