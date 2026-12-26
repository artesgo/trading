use std::collections::HashMap;

use reqwest::Client;
use serde::Serialize;
use serde_json::Value;
use tauri::State;
use tokio::sync::OnceCell;

pub const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const MODULES: &str = "summaryDetail,defaultKeyStatistics,financialData";

// Timeframe -> (yahoo interval, range). Longer history so weekly/monthly bars have enough depth.
// Hourly is deliberately short: 72d ≈ 500 bars, the count the daily chart shows.
// 730d of 1h bars is ~5,000 candles and rendering/animating all of them drags the UI.
fn interval_range(tf: &str) -> (&'static str, &'static str) {
    match tf {
        "hourly" => ("1h", "72d"),
        "4h" => ("4h", "730d"),
        "weekly" => ("1wk", "10y"),
        "monthly" => ("1mo", "10y"),
        _ => ("1d", "2y"),
    }
}

pub struct AppState {
    pub client: Client,
    pub crumb: OnceCell<String>,
}

#[derive(Serialize)]
pub struct Candle {
    t: i64,
    o: f64,
    h: f64,
    l: f64,
    c: f64,
    v: Option<f64>,
}

#[derive(Serialize, Clone)]
pub struct Metrics {
    pe: Option<f64>,
    pb: Option<f64>,
    roe: Option<f64>,
    de: Option<f64>,
    margin: Option<f64>,
    dy: Option<f64>,
}

impl Metrics {
    fn none() -> Self {
        Metrics { pe: None, pb: None, roe: None, de: None, margin: None, dy: None }
    }
}

#[derive(Serialize)]
pub struct Dividend {
    t: i64,
    a: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    ticker: String,
    name: String,
    score: Option<i32>,
    metrics: Metrics,
    candles: Vec<Candle>,
    dividends: Vec<Dividend>,
    next_div: Option<i64>, // anticipated next ex-dividend date (epoch seconds)
}

#[derive(Serialize)]
pub struct Row {
    ticker: String,
    name: String,
    score: Option<i32>,
    metrics: Metrics,
}

// Yahoo mixes {raw, fmt} objects with plain numbers.
fn num(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::Object(_) => v.get("raw").and_then(Value::as_f64),
        _ => None,
    }
}

fn pick(result: &Value, key: &str) -> Option<f64> {
    ["summaryDetail", "defaultKeyStatistics", "financialData"]
        .iter()
        .filter_map(|m| result.get(*m)?.get(key))
        .find_map(num)
}

fn url_encode(s: &str) -> String {
    s.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~') {
                c.to_string()
            } else {
                format!("%{:02X}", c as u32)
            }
        })
        .collect()
}

impl AppState {
    // Yahoo requires a cookie + crumb for quote data. fc.yahoo.com sets the
    // cookie (it answers 404, which we ignore); getcrumb then returns the crumb.
    async fn crumb(&self) -> &str {
        self.crumb
            .get_or_init(|| async {
                let _ = self.client.get("https://fc.yahoo.com").send().await;
                match self.client.get("https://query1.finance.yahoo.com/v1/test/getcrumb").send().await {
                    Ok(r) if r.status().is_success() => r.text().await.unwrap_or_default(),
                    _ => String::new(),
                }
            })
            .await
    }

    async fn history(&self, ticker: &str, tf: &str) -> Result<(Vec<Candle>, Vec<Dividend>), String> {
        let (interval, range) = interval_range(tf);
        let url = format!(
            "https://query1.finance.yahoo.com/v8/finance/chart/{ticker}?range={range}&interval={interval}&events=div"
        );
        let body: Value = self
            .client
            .get(&url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?
            .json()
            .await
            .map_err(|e| e.to_string())?;
        let result = body.pointer("/chart/result/0").ok_or("no price data")?;
        let ts = result["timestamp"].as_array().ok_or("no price data")?;
        let quote = result.pointer("/indicators/quote/0").ok_or("no price data")?;
        let cols = ["open", "high", "low", "close"];
        let vol = quote.get("volume");
        let mut candles = Vec::new();
        for (i, t) in ts.iter().enumerate() {
            let Some(t) = t.as_i64() else { continue };
            let vals: Option<Vec<f64>> = cols.iter().map(|c| quote.get(*c)?.get(i)?.as_f64()).collect();
            if let Some(v) = vals {
                candles.push(Candle { t, o: v[0], h: v[1], l: v[2], c: v[3], v: vol.and_then(|a| a.get(i)).and_then(Value::as_f64) });
            }
        }
        if candles.is_empty() {
            return Err("no price data".into());
        }
        let mut dividends = Vec::new();
        if let Some(obj) = result.pointer("/events/dividends").and_then(Value::as_object) {
            for (ts, amt) in obj {
                let a = amt.as_f64().or_else(|| amt.get("amount").and_then(Value::as_f64));
                if let (Some(t), Some(a)) = (ts.parse::<i64>().ok(), a) {
                    dividends.push(Dividend { t, a });
                }
            }
            dividends.sort_by_key(|d| d.t);
        }
        Ok((candles, dividends))
    }

    async fn fundamentals(&self, ticker: &str) -> Result<Metrics, String> {
        let crumb = url_encode(self.crumb().await);
        let url = format!(
            "https://query1.finance.yahoo.com/v10/finance/quoteSummary/{ticker}?modules={MODULES}&crumb={crumb}"
        );
        let body: Value = self
            .client
            .get(&url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .error_for_status()
            .map_err(|e| e.to_string())?
            .json()
            .await
            .map_err(|e| e.to_string())?;
        let result = body.pointer("/quoteSummary/result/0").ok_or_else(|| {
            body.pointer("/quoteSummary/error/description")
                .and_then(Value::as_str)
                .or_else(|| body.pointer("/finance/error/description").and_then(Value::as_str))
                .unwrap_or("quote failed")
                .to_string()
        })?;
        let metrics = Metrics {
            pe: pick(result, "trailingPE"),
            pb: pick(result, "priceToBook"),
            roe: pick(result, "returnOnEquity"),
            de: pick(result, "debtToEquity"),
            margin: pick(result, "profitMargins"),
            dy: pick(result, "dividendYield"),
        };
        Ok(metrics)
    }

    // Company names and the anticipated ex-dividend date come from the v7 quote
    // endpoint (batched: one request for all tickers). Ticker -> (name, next ex-div).
    async fn names(&self, tickers: &[String]) -> HashMap<String, (String, Option<i64>)> {
        let mut out = HashMap::new();
        if tickers.is_empty() {
            return out;
        }
        let crumb = url_encode(self.crumb().await);
        let url = format!(
            "https://query1.finance.yahoo.com/v7/finance/quote?symbols={}&crumb={crumb}",
            tickers.join(",")
        );
        let body = async {
            let r = self.client.get(&url).send().await.map_err(|e| e.to_string())?;
            let r = r.error_for_status().map_err(|e| e.to_string())?;
            r.json::<Value>().await.map_err(|e| e.to_string())
        }
        .await;
        let Ok(body) = body else { return out };
        if let Some(arr) = body.pointer("/quoteResponse/result").and_then(Value::as_array) {
            for q in arr {
                if let (Some(sym), Some(name)) = (
                    q["symbol"].as_str(),
                    q["shortName"].as_str().or_else(|| q["longName"].as_str()),
                ) {
                    out.insert(sym.to_string(), (name.to_string(), q["ExDividendDate"].as_i64()));
                }
            }
        }
        out
    }
}

// Port of the Python value_score: weighted P/E, P/B, ROE, D/E (percent),
// margin, dividend yield -> 0-100. Missing metrics are skipped entirely.
fn value_score(metrics: &Metrics) -> Option<i32> {
    let Metrics { pe, pb, roe, de, margin, dy } = metrics;
    let parts: [(&Option<f64>, fn(f64) -> bool, fn(f64) -> bool, i32, i32); 6] = [
        (pe, |v| v > 0.0 && v < 15.0, |v| v > 0.0 && v <= 25.0, 100, 50),
        (pb, |v| v < 3.0, |v| v <= 5.0, 100, 50),
        (roe, |v| v > 0.15, |v| v > 0.05, 100, 50),
        (de, |v| v < 80.0, |v| v <= 150.0, 100, 50),
        (margin, |v| v > 0.10, |v| v > 0.03, 100, 50),
        (dy, |v| v > 0.02, |v| v > 0.005, 50, 25),
    ];
    let mut score = 0;
    let mut used = 0;
    for (value, good, mid, good_pts, mid_pts) in parts {
        if let Some(v) = *value {
            used += 1;
            score += if good(v) { good_pts } else if mid(v) { mid_pts } else { 0 };
        }
    }
    if used == 0 {
        None
    } else {
        Some((score as f64 / used as f64).round() as i32)
    }
}

#[tauri::command]
pub async fn analyze(ticker: String, tf: Option<String>, state: State<'_, AppState>) -> Result<Analysis, String> {
    let ticker = ticker.to_uppercase();
    let one = vec![ticker.clone()];
    let (hist, fund, names) = tokio::join!(
        state.history(&ticker, tf.as_deref().unwrap_or("daily")),
        state.fundamentals(&ticker),
        state.names(&one)
    );
    let (candles, dividends) = hist?;
    // Fundamentals and names are optional: a chart still loads without them (score n/a).
    let metrics = fund.unwrap_or_else(|_| Metrics::none());
    let quote = names.get(&ticker);
    let name = quote.map(|(n, _)| n.clone()).unwrap_or_else(|| ticker.clone());
    let next_div = quote.and_then(|(_, d)| *d);
    let score = value_score(&metrics);
    Ok(Analysis { ticker, name, score, metrics, candles, dividends, next_div })
}

// Candles only (no fundamentals): the frontend computes value signals from
// these with the same indicator code the chart uses.
#[tauri::command]
pub async fn history(ticker: String, tf: Option<String>, state: State<'_, AppState>) -> Result<Vec<Candle>, String> {
    let ticker = ticker.to_uppercase();
    let (candles, _) = state.history(&ticker, tf.as_deref().unwrap_or("daily")).await?;
    Ok(candles)
}

#[tauri::command]
pub async fn screen(tickers: Vec<String>, state: State<'_, AppState>) -> Result<Vec<Row>, String> {
    let tickers: Vec<String> = tickers
        .iter()
        .map(|t| t.trim().to_uppercase())
        .filter(|t| !t.is_empty())
        .collect();
    let names = state.names(&tickers).await;
    let mut rows = Vec::new();
    for t in &tickers {
        if let Ok(metrics) = state.fundamentals(t).await {
            rows.push(Row {
                ticker: t.clone(),
                name: names.get(t).map(|(n, _)| n.clone()).unwrap_or_else(|| t.clone()),
                score: value_score(&metrics),
                metrics,
            });
        }
    }
    rows.sort_by(|a, b| b.score.unwrap_or(-1).cmp(&a.score.unwrap_or(-1)));
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(pe: Option<f64>, pb: Option<f64>, roe: Option<f64>, de: Option<f64>, margin: Option<f64>, dy: Option<f64>) -> Metrics {
        Metrics { pe, pb, roe, de, margin, dy }
    }

    #[test]
    fn score_matches_python_rules() {
        // AAPL-like snapshot: 0 + 0 + 100 + 50 + 100 + 0 = 250/6 -> 41.7 -> 42
        assert_eq!(value_score(&m(Some(38.0), Some(44.0), Some(1.42), Some(84.3), Some(0.276), Some(0.0033))), Some(42));
        // Cheap, profitable, low-debt: 550/6 -> 91.7 -> 92 (div yield caps at 50 pts)
        assert_eq!(value_score(&m(Some(12.0), Some(2.0), Some(0.2), Some(50.0), Some(0.15), Some(0.03))), Some(92));
        assert_eq!(value_score(&m(None, None, None, None, None, None)), None);
    }

    #[test]
    fn missing_metrics_are_skipped() {
        assert_eq!(value_score(&m(None, None, Some(0.3), None, None, None)), Some(100));
    }
}