//! Touch ID via the LocalAuthentication framework.

#[derive(Debug)]
pub enum TouchError {
    Cancelled,
    Failed(String),
}

#[cfg(target_os = "macos")]
pub fn available() -> bool {
    use objc2_local_authentication::{LAContext, LAPolicy};
    unsafe {
        let ctx = LAContext::new();
        ctx.canEvaluatePolicy_error(LAPolicy::DeviceOwnerAuthenticationWithBiometrics)
            .is_ok()
    }
}

#[cfg(not(target_os = "macos"))]
pub fn available() -> bool {
    false
}

#[cfg(target_os = "macos")]
pub fn prompt(reason: &str) -> Result<(), TouchError> {
    use block2::RcBlock;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAPolicy};
    use std::sync::mpsc;

    let policy = LAPolicy::DeviceOwnerAuthenticationWithBiometrics;
    let (tx, rx) = mpsc::channel::<Result<(), (Option<isize>, Option<String>)>>();

    // The closure returns the final TouchError mapping so the result type is
    // uniform (either a preflight failure or the reply outcome).
    autoreleasepool(|_| {
        unsafe {
            let ctx = LAContext::new();
            if let Err(err) = ctx.canEvaluatePolicy_error(policy) {
                return Err(TouchError::Failed(format!(
                    "Touch ID unavailable ({} {})",
                    err.domain(),
                    err.code()
                )));
            }

            let reason = NSString::from_str(reason);
            let reply_tx = tx.clone();
            let block = RcBlock::new(move |success: Bool, error: *mut NSError| {
                if success.as_bool() {
                    let _ = reply_tx.send(Ok(()));
                } else if error.is_null() {
                    let _ = reply_tx.send(Err((None, None)));
                } else {
                    let error = &*error;
                    let message = error.localizedDescription().to_string();
                    let _ = reply_tx.send(Err((Some(error.code()), Some(message))));
                }
            });

            ctx.evaluatePolicy_localizedReason_reply(policy, &reason, &block);

            // The reply block runs on LocalAuthentication's own queue.
            let outcome = rx.recv_timeout(std::time::Duration::from_secs(120));
            ctx.invalidate();

            match outcome {
                Ok(Ok(())) => Ok(()),
                Ok(Err((Some(code), _))) if matches!(code, -1 | -2 | -3 | -4 | -9 | -10) => {
                    Err(TouchError::Cancelled)
                }
                Ok(Err((_, message))) => Err(TouchError::Failed(
                    message.unwrap_or_else(|| "Touch ID authentication failed".to_string()),
                )),
                Err(_) => Err(TouchError::Failed("Touch ID timed out".to_string())),
            }
        }
    })
}

#[cfg(not(target_os = "macos"))]
pub fn prompt(_reason: &str) -> Result<(), TouchError> {
    Err(TouchError::Cancelled)
}
