from studytracker import create_app

app = create_app()

if __name__ == "__main__":
    # http://localhost:5000 serves the app and the API
    app.run(debug=True, port=5000)
