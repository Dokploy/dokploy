use axum::http::StatusCode;
use axum::response::{IntoResponse, Redirect, Response};

use crate::ui;

#[derive(Debug)]
pub enum AppError {
    LoginRequired,
    Forbidden(&'static str),
    NotFound,
    BadRequest(String),
    /// The managed server refused or failed an operation; the text is safe to show.
    Remote(String),
    Internal(anyhow::Error),
}

pub type AppResult<T> = Result<T, AppError>;

pub fn bad<T>(message: impl Into<String>) -> AppResult<T> {
    Err(AppError::BadRequest(message.into()))
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        anyhow::Error::from(e).into()
    }
}

impl From<anyhow::Error> for AppError {
    fn from(e: anyhow::Error) -> Self {
        Self::Internal(e)
    }
}

impl From<sqlx::Error> for AppError {
    fn from(e: sqlx::Error) -> Self {
        match e {
            sqlx::Error::RowNotFound => Self::NotFound,
            e => Self::Internal(e.into()),
        }
    }
}

impl AppError {
    pub fn status(&self) -> StatusCode {
        match self {
            Self::LoginRequired => StatusCode::UNAUTHORIZED,
            Self::Forbidden(_) => StatusCode::FORBIDDEN,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::BadRequest(_) => StatusCode::BAD_REQUEST,
            Self::Remote(_) => StatusCode::BAD_GATEWAY,
            Self::Internal(_) => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let status = self.status();
        let message = match self {
            Self::LoginRequired => return Redirect::to("/login").into_response(),
            Self::Forbidden(m) => m.to_string(),
            Self::NotFound => "Not found.".into(),
            Self::BadRequest(m) | Self::Remote(m) => m,
            Self::Internal(e) => {
                tracing::error!("{e:#}");
                "Something went wrong. The details are in the server log.".into()
            }
        };
        (status, ui::error_page(status, &message)).into_response()
    }
}
