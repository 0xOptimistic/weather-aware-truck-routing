import {
  Box,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import RiskBadge from "./RiskBadge";

const THRESHOLDS = [
  { metric: "Wind Speed", low: "< 25 mph", mod: "25–34", high: "35–44", severe: "45–54", noTravel: "≥ 55 mph" },
  { metric: "Rainfall Rate", low: "< 0.10 in/hr", mod: "0.10–0.25", high: "0.25–0.50", severe: "0.50–1.00", noTravel: "> 1.00" },
  { metric: "Snowfall Rate", low: "< 0.5 in/hr", mod: "0.5–1.0", high: "1.0–2.0", severe: "2.0–3.0", noTravel: "> 3.0" },
];

export default function RulesModal({ open, onClose }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      fullWidth
      aria-labelledby="rules-modal-title"
      PaperProps={{ sx: { borderRadius: 3 } }}
    >
      <DialogTitle
        id="rules-modal-title"
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          pb: 1,
          fontWeight: 700,
          color: "primary.main",
        }}
      >
        Weather Risk &amp; Load-Weight Rules
        <IconButton onClick={onClose} aria-label="Close risk rules modal" size="small">
          <CloseIcon />
        </IconButton>
      </DialogTitle>

      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2, lineHeight: 1.5 }}>
          Each checkpoint along all 3 routes is evaluated at the truck&apos;s estimated arrival
          time (ETA) using Open-Meteo hourly forecasts. Overall risk equals the highest tier
          triggered by wind (after load rules), rain, or snow.
        </Typography>

        <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
          <Table size="small" aria-label="Weather risk thresholds">
            <TableHead>
              <TableRow sx={{ bgcolor: "#eef3f5" }}>
                <TableCell sx={{ fontWeight: 700 }}>Condition</TableCell>
                <TableCell><RiskBadge level="Low" /></TableCell>
                <TableCell><RiskBadge level="Moderate" /></TableCell>
                <TableCell><RiskBadge level="High" /></TableCell>
                <TableCell><RiskBadge level="Severe" /></TableCell>
                <TableCell><RiskBadge level="No Travel" /></TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {THRESHOLDS.map((row) => (
                <TableRow key={row.metric}>
                  <TableCell sx={{ fontWeight: 700 }}>{row.metric}</TableCell>
                  <TableCell>{row.low}</TableCell>
                  <TableCell>{row.mod}</TableCell>
                  <TableCell>{row.high}</TableCell>
                  <TableCell>{row.severe}</TableCell>
                  <TableCell>{row.noTravel}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>

        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" },
            gap: 1.5,
          }}
        >
          <Paper variant="outlined" sx={{ p: 1.75, bgcolor: "#f8fbfc" }}>
            <Typography variant="subtitle2" fontWeight={700} color="primary.main" mb={0.75}>
              Load-Weight Wind Overrides
            </Typography>
            <Box component="ul" sx={{ m: 0, pl: 2.25, fontSize: 13, color: "text.secondary", lineHeight: 1.65 }}>
              <li><strong>≥ 55 mph</strong> → <strong>No Travel</strong> (any load weight)</li>
              <li><strong>45–54 mph</strong> + <strong>&gt; 30,000 lb</strong> → <strong>No Travel</strong></li>
              <li><strong>35–44 mph</strong> + <strong>&gt; 40,000 lb</strong> → <strong>Severe</strong></li>
            </Box>
          </Paper>

          <Paper variant="outlined" sx={{ p: 1.75, bgcolor: "#f8fbfc" }}>
            <Typography variant="subtitle2" fontWeight={700} color="primary.main" mb={0.75}>
              Recommendation Priority
            </Typography>
            <Box component="ol" sx={{ m: 0, pl: 2.25, fontSize: 13, color: "text.secondary", lineHeight: 1.65 }}>
              <li>Fewest <strong>No Travel</strong> miles</li>
              <li>Fewest <strong>Severe</strong> miles</li>
              <li>Fewest <strong>High</strong> miles</li>
              <li>Lowest weighted average risk score</li>
              <li>Shortest total travel time</li>
            </Box>
          </Paper>
        </Box>
      </DialogContent>
    </Dialog>
  );
}
