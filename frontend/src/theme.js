import { createTheme } from "@mui/material/styles";

const theme = createTheme({
  palette: {
    mode: "light",
    primary: {
      main: "#07333d",
      light: "#0c4d5a",
      dark: "#042128",
      contrastText: "#ffffff",
    },
    secondary: {
      main: "#e04f5f",
      light: "#e87885",
      dark: "#b93342",
      contrastText: "#ffffff",
    },
    background: {
      default: "#f3f6f8",
      paper: "#ffffff",
    },
    text: {
      primary: "#10242b",
      secondary: "#4a636c",
    },
    divider: "#d8e2e6",
    success: {
      main: "#15803d",
      light: "#dcfce7",
    },
    warning: {
      main: "#b45309",
      light: "#fef3c7",
    },
    error: {
      main: "#b91c1c",
      light: "#fee2e2",
    },
  },
  typography: {
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    button: {
      textTransform: "none",
      fontWeight: 600,
    },
  },
  shape: {
    borderRadius: 10,
  },
  components: {
    MuiButton: {
      defaultProps: {
        disableElevation: true,
      },
      styleOverrides: {
        root: {
          borderRadius: 8,
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        outlined: {
          borderColor: "#d8e2e6",
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          fontWeight: 600,
        },
      },
    },
    MuiTextField: {
      defaultProps: {
        size: "small",
        fullWidth: true,
      },
    },
    MuiTooltip: {
      defaultProps: {
        arrow: true,
      },
    },
  },
});

export default theme;
