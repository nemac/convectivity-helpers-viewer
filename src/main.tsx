import React from "react";
import { createRoot } from "react-dom/client";
import { CssBaseline, ThemeProvider, createTheme } from "@mui/material";
import App from "./App";
import { BULLDOG_BLUE, NIGHT_SKY } from "./brand";

const theme = createTheme({
  typography: {
    fontFamily: "Figtree, Helvetica, Arial, sans-serif",
    // One step up from MUI's 14, so all the text is a little larger (the
    // user asked, 2026-12-01). Sizes set by hand in sx were raised by 1 px.
    fontSize: 15,
    // the card titles in the panel: one size and weight on every card
    subtitle2: { fontSize: 15, fontWeight: 700 },
  },
  palette: {
    primary: { main: BULLDOG_BLUE, dark: NIGHT_SKY },
  },
  // No pale pulse behind a button or tab with keyboard focus: it faded the
  // fill under white text below 4.5:1. The focus ring in index.html shows
  // focus instead; the ripple on a click stays.
  components: {
    MuiButton: { defaultProps: { disableFocusRipple: true } },
    MuiIconButton: { defaultProps: { disableFocusRipple: true } },
    MuiTab: { defaultProps: { disableFocusRipple: true } },
  },
});

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <App />
    </ThemeProvider>
  </React.StrictMode>
);
